import { recordAudit } from './audit';
import type { Env } from './env';
import { FIREBASE_UID, lookupEmails } from './firebase-auth';
import { commit, WriteBatch } from './firestore';
import { HttpError, json, readJson } from './http';
import { MEMBER_STATUSES } from './model';
import { requireAdmin, requireRecentSignIn } from './roles';
import type { Account } from './users';

// Admins export the members list, as filtered on the Members page, to CSV or Excel (FR-3.6,
// NKB-404). The app already holds the list (read from Firestore for the page), so it builds the
// file itself; the Worker records the export in the audit log and gives the members' email
// addresses, which the list does not have, from Firebase Auth. The entry is saved before the
// addresses are given, so no export goes unrecorded.

/** The file types the app makes. */
export const EXPORT_FORMATS = ['csv', 'xlsx'] as const;

/**
 * The most members one export may name: twice the 1,000 the app is built for. Each 100 cost one
 * Firebase Auth lookup, and the free plan allows a request 50 subrequests in all, some of which
 * checking the sign-in takes, so 2,000 (20 lookups) leaves room to spare. The app says so before
 * asking (src/app/core/member-export.ts).
 */
export const MAX_EXPORT_MEMBERS = 2000;

/**
 * POST /v1/members/export with the format, the user IDs of the members exported and the filters
 * the list had: { format, uids, filters: { status, graduationYear, constitution, searched } }. Needs a recent
 * sign-in, as the file holds every member's personal details. Records members.export with the
 * format, how many members, and the filters; for a name search only that there was one, as the
 * search text may be a member's name, which the log never holds (model.ts). Answers with
 * { emails: { uid: email } } for the members whose account has an email.
 */
export async function exportMembers(request: Request, env: Env, admin: Account): Promise<Response> {
  requireAdmin(admin);
  requireRecentSignIn(admin);
  const body = await readJson(request);
  const format = checkFormat(body['format']);
  const uids = checkUids(body['uids']);
  const filters = checkFilters(body['filters']);

  const emails = await lookupEmails(env, uids);

  const batch = new WriteBatch();
  recordAudit(batch, admin, 'members.export', null, {
    format,
    members: uids.length,
    status: filters.status,
    graduationYear: filters.graduationYear,
    constitution: filters.constitution,
    searched: filters.searched,
  });
  await commit(env, batch);

  return json({ emails: Object.fromEntries(emails) });
}

function checkFormat(value: unknown): (typeof EXPORT_FORMATS)[number] {
  if (!EXPORT_FORMATS.includes(value as (typeof EXPORT_FORMATS)[number])) {
    throw new HttpError(400, 'Choose CSV or Excel');
  }
  return value as (typeof EXPORT_FORMATS)[number];
}

const TOO_MANY = `Export at most ${MAX_EXPORT_MEMBERS.toLocaleString('en')} members at a time: narrow the list with the filters`;

function checkUids(value: unknown): string[] {
  if (Array.isArray(value) && value.length > MAX_EXPORT_MEMBERS) {
    throw new HttpError(400, TOO_MANY);
  }
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((uid) => typeof uid === 'string' && FIREBASE_UID.test(uid))
  ) {
    throw new HttpError(400, 'Name the members to export');
  }
  const uids = value as string[];
  if (new Set(uids).size !== uids.length) {
    throw new HttpError(400, 'Name each member once');
  }
  return uids;
}

interface ExportFilters {
  status: string | null;
  graduationYear: number | null;
  /** Who has accepted the current constitution version (FR-6.10, NKB-703). */
  constitution: string | null;
  searched: boolean;
}

const CONSTITUTION_FILTERS: readonly string[] = ['accepted', 'toAccept'];

function checkFilters(value: unknown): ExportFilters {
  const filters = (value ?? {}) as Record<string, unknown>;
  const status = filters['status'] ?? null;
  const graduationYear = filters['graduationYear'] ?? null;
  const constitution = filters['constitution'] ?? null;
  const searched = filters['searched'] ?? false;
  if (
    typeof filters !== 'object' ||
    Array.isArray(filters) ||
    (status !== null && !MEMBER_STATUSES.includes(status as (typeof MEMBER_STATUSES)[number])) ||
    (graduationYear !== null && !Number.isInteger(graduationYear)) ||
    (constitution !== null && !CONSTITUTION_FILTERS.includes(constitution as string)) ||
    typeof searched !== 'boolean'
  ) {
    throw new HttpError(400, 'The filters are not valid');
  }
  return {
    status: status as string | null,
    graduationYear: graduationYear as number | null,
    constitution: constitution as string | null,
    searched,
  };
}
