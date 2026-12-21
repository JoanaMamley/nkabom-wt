import { autoId, recordAudit } from './audit';
import { queueConstitutionNotices } from './constitution-notices';
import type { Env } from './env';
import { runTransaction, SERVER_TIME, type Transaction } from './firestore';
import { HttpError, json, readJson } from './http';
import {
  CONSTITUTION_INDEX,
  CONSTITUTION_VERSIONS,
  type ConstitutionIndex,
  type ConstitutionVersion,
  type ConstitutionVersionSummary,
  MAX_CONSTITUTION_SUMMARY_LENGTH,
  MAX_CONSTITUTION_TEXT_LENGTH,
  MAX_CONSTITUTION_VERSION_LENGTH,
  MEMBERS,
  type MemberProfile,
  USERS,
} from './model';
import { CONSTITUTION_CHANGED } from './members';
import { isAdmin, requireAdmin } from './roles';
import type { Account } from './users';

// The constitution (FR-6.4 to FR-6.6, NKB-702). Admins publish versions only through here: the
// rules deny every client write, and there is no endpoint to change or delete a version, so each
// stays as it was published.

/** The fields POST /v1/constitution takes, and no others. */
const PUBLISH_FIELDS = ['version', 'effectiveDate', 'summary', 'text'] as const;

/**
 * POST /v1/constitution with { version, effectiveDate, summary, text }: an admin publishes a new
 * version, which becomes the current one at once, and the audit log records it (FR-6.6). The
 * text marks each article with a line starting "# " and each section with "## ".
 */
export async function publishConstitution(
  request: Request,
  env: Env,
  admin: Account,
): Promise<Response> {
  requireAdmin(admin);
  const body = await readJson(request);
  const unknown = Object.keys(body).find(
    (field) => !(PUBLISH_FIELDS as readonly string[]).includes(field),
  );
  if (unknown) {
    throw new HttpError(400, `${unknown} cannot be set`);
  }
  const version = text(body.version, 'The version number', MAX_CONSTITUTION_VERSION_LENGTH);
  const effectiveDate = calendarDate(body.effectiveDate);
  const summary = text(body.summary, 'The summary of changes', MAX_CONSTITUTION_SUMMARY_LENGTH);
  const constitution = constitutionText(body.text);

  const published = await runTransaction(env, async (tx) => {
    const index = await readIndex(tx);
    const taken = index?.versions.some(
      (earlier) => earlier.version.toLowerCase() === version.toLowerCase(),
    );
    if (taken) {
      throw new HttpError(409, `Version ${version} has already been published`);
    }
    // One time for the version and its place in the list: server times cannot go in a list.
    const summaryOf: ConstitutionVersionSummary = {
      id: autoId(),
      version,
      effectiveDate,
      summary,
      publishedAt: new Date(),
      publishedByUid: admin.uid,
    };
    const { id, ...fields } = summaryOf;
    const record: ConstitutionVersion = { ...fields, text: constitution };
    tx.create(`${CONSTITUTION_VERSIONS}/${id}`, { ...record });
    const next: ConstitutionIndex = {
      current: summaryOf,
      versions: [summaryOf, ...(index?.versions ?? [])],
    };
    tx.set(CONSTITUTION_INDEX, { ...next });
    // The admin who wrote and confirmed the version has accepted it, so it does not stop them.
    tx.update(`${USERS}/${admin.uid}`, acceptance(summaryOf));
    recordAudit(tx, admin, 'constitution.publish', { type: 'constitution', id }, { version });
    return summaryOf;
  });

  // FR-6.7: the approved members are emailed of it, starting now (NKB-704).
  await queueConstitutionNotices(env);
  return json(published, 201);
}

/** The member statuses held to the current version (FR-6.9): the others see Home only anyway. */
const BOUND_STATUSES: readonly string[] = ['pending', 'active'];

/**
 * POST /v1/constitution/accept with { versionId }: the caller accepts the current version
 * (FR-6.9, FR-6.11, NKB-703), which the app holds them to after each new one is published. It is
 * recorded where the version they accepted at registration is: members/{uid} for a pending or
 * approved member, users/{uid} for an admin, who has no profile. A version that is no longer the
 * current one is refused with the code CONSTITUTION_CHANGED, as at registration, so no one
 * accepts a version they did not read. Accepting the version already accepted changes nothing.
 */
export async function acceptConstitution(
  request: Request,
  env: Env,
  account: Account,
): Promise<Response> {
  const { versionId, ...rest } = await readJson(request);
  const unknown = Object.keys(rest)[0];
  if (unknown) {
    throw new HttpError(400, `${unknown} cannot be set`);
  }
  if (typeof versionId !== 'string' || versionId === '') {
    throw new HttpError(400, 'Say which version you accept');
  }
  const admin = isAdmin(account);
  const path = `${admin ? USERS : MEMBERS}/${account.uid}`;

  const accepted = await runTransaction(env, async (tx) => {
    const [index, record] = (await tx.getAll(CONSTITUTION_INDEX, path)) as [
      ConstitutionIndex | null,
      (Partial<MemberProfile> & { constitutionVersionId?: string }) | null,
    ];
    if (!index) {
      throw new HttpError(409, 'No constitution has been published yet');
    }
    if (index.current.id !== versionId) {
      throw new HttpError(
        409,
        'A new version of the constitution has been published. Read it and accept that one.',
        CONSTITUTION_CHANGED,
      );
    }
    if (!admin && (!record || !BOUND_STATUSES.includes(record.status ?? ''))) {
      // Not registered (the registration form accepts it), or not approved or deactivated.
      throw new HttpError(403, 'Only members and admins accept the constitution');
    }
    if (record?.constitutionVersionId !== versionId) {
      tx.update(path, acceptance(index.current));
    }
    return index.current;
  });

  return json({ versionId: accepted.id, version: accepted.version });
}

/** The fields that record a version as accepted, now. */
function acceptance(version: ConstitutionVersionSummary) {
  return {
    constitutionVersionId: version.id,
    constitutionVersion: version.version,
    constitutionAcceptedAt: SERVER_TIME,
  };
}

/** The constitution index, read in a transaction, or null before the first version. */
async function readIndex(tx: Transaction): Promise<ConstitutionIndex | null> {
  const [index] = await tx.getAll(CONSTITUTION_INDEX);
  return index as ConstitutionIndex | null;
}

function text(value: unknown, label: string, max: number): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed === '' || trimmed.length > max) {
    throw new HttpError(400, `${label} must be 1 to ${max} characters`);
  }
  return trimmed;
}

// A real calendar date, YYYY-MM-DD. It may be in the past or the future.
function calendarDate(value: unknown): string {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (match) {
    const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    if (date.toISOString().slice(0, 10) === match[0] && match[0] >= '1900-01-01') {
      return match[0];
    }
  }
  throw new HttpError(400, 'The effective date must be a real date');
}

// FR-6.2: the page is organised by article, so the text needs at least one.
function constitutionText(value: unknown): string {
  // Line endings as one kind, so the app splits the text the same way on every device.
  const normalised = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
  if (normalised === '' || normalised.length > MAX_CONSTITUTION_TEXT_LENGTH) {
    throw new HttpError(
      400,
      `The constitution must be 1 to ${MAX_CONSTITUTION_TEXT_LENGTH} characters`,
    );
  }
  if (!/^# +\S/m.test(normalised)) {
    throw new HttpError(400, 'Start each article on a line beginning "# "');
  }
  return normalised;
}
