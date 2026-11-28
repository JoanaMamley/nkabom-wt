import { autoId, recordAudit } from './audit';
import type { Env } from './env';
import { runTransaction, type Transaction } from './firestore';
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
} from './model';
import { requireAdmin } from './roles';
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
      publishedBy: admin.name ?? admin.email,
    };
    const { id, ...fields } = summaryOf;
    const record: ConstitutionVersion = { ...fields, text: constitution };
    tx.create(`${CONSTITUTION_VERSIONS}/${id}`, { ...record });
    const next: ConstitutionIndex = {
      current: summaryOf,
      versions: [summaryOf, ...(index?.versions ?? [])],
    };
    tx.set(CONSTITUTION_INDEX, { ...next });
    recordAudit(tx, admin, 'constitution.publish', { type: 'constitution', id }, { version });
    return summaryOf;
  });

  return json(published, 201);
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
