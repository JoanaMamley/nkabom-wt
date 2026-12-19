import { recordAudit } from './audit';
import type { Env } from './env';
import { FIREBASE_UID } from './firebase-auth';
import { runTransaction, SERVER_TIME } from './firestore';
import { HttpError, json, readJson } from './http';
import { changeProfile, checkDetails, type MemberDetails, readMember } from './members';
import type { MemberProfile, MemberStatus } from './model';
import { requireAdmin } from './roles';
import type { Account } from './users';

// Admins change a member's record (FR-3.8, NKB-402): edit their details, deactivate them, or
// reactivate them. Each change is saved with its audit log entry in one transaction, so none goes
// unrecorded, and the directory is kept in step by changeProfile. The entry names the member by
// user ID and an edit by the fields changed, never their values, so deleting the account
// (NKB-309) leaves no personal data in the log.

/**
 * PATCH /v1/members/{uid} with any of the detail fields but the photo, which only the member
 * changes: saves those that differ from the record, whatever the member's status, and records
 * member.edit with the names of the fields changed. With none different it changes nothing and
 * records nothing. Answers with the fields changed.
 */
export async function editMember(
  request: Request,
  env: Env,
  admin: Account,
  uid: string,
): Promise<Response> {
  requireAdmin(admin);
  checkUid(uid);
  const body = await readJson(request);
  if ('photoPath' in body) {
    throw new HttpError(400, 'Only the member can change their photo');
  }
  const details = await checkDetails(env, uid, body, false);

  const changed = await runTransaction(env, async (tx) => {
    const { profile, listed } = await readMember(tx, uid);
    if (!profile) {
      throw new HttpError(404, 'There is no such member');
    }
    const changes = Object.fromEntries(
      Object.entries(details).filter(
        ([field, value]) => profile[field as keyof MemberDetails] !== value,
      ),
    ) as Partial<MemberDetails>;
    const fields = Object.keys(changes);
    if (fields.length > 0) {
      changeProfile(tx, uid, profile, listed, changes);
      recordAudit(
        tx,
        admin,
        'member.edit',
        { type: 'member', id: uid },
        {
          fields: fields.join(', '),
        },
      );
    }
    return fields;
  });
  return json({ uid, changed });
}

/**
 * POST /v1/members/{uid}/deactivate: an active member becomes deactivated, which takes them out
 * of the directory and leaves them only the page that says so (NKB-306). They keep their login,
 * so they can still read that page and ask for their account to be deleted (NKB-309).
 */
export function deactivateMember(env: Env, admin: Account, uid: string): Promise<Response> {
  return setStatus(env, admin, uid, 'active', 'deactivated');
}

/** POST /v1/members/{uid}/reactivate: a deactivated member becomes active again. */
export function reactivateMember(env: Env, admin: Account, uid: string): Promise<Response> {
  return setStatus(env, admin, uid, 'deactivated', 'active');
}

async function setStatus(
  env: Env,
  admin: Account,
  uid: string,
  from: MemberStatus,
  to: 'active' | 'deactivated',
): Promise<Response> {
  requireAdmin(admin);
  checkUid(uid);
  await runTransaction(env, async (tx) => {
    const { profile, listed } = await readMember(tx, uid);
    if (!profile) {
      throw new HttpError(404, 'There is no such member');
    }
    // Two admins at once, or a page left open: the first change stands. Pending and rejected
    // registrations are decided on the Registrations page instead.
    if (profile.status !== from) {
      throw new HttpError(
        409,
        to === 'deactivated'
          ? 'Only an active member can be deactivated'
          : 'Only a deactivated member can be reactivated',
      );
    }
    const at = SERVER_TIME as unknown as Date;
    const changes: Partial<MemberProfile> =
      to === 'deactivated'
        ? { status: 'deactivated', deactivatedAt: at }
        : { status: 'active', reactivatedAt: at };
    changeProfile(tx, uid, profile, listed, changes);
    recordAudit(tx, admin, to === 'deactivated' ? 'member.deactivate' : 'member.reactivate', {
      type: 'member',
      id: uid,
    });
  });
  return json({ uid, status: to });
}

// User IDs are letters and digits only, so anything else names no member.
function checkUid(uid: string): void {
  if (!FIREBASE_UID.test(uid)) {
    throw new HttpError(404, 'There is no such member');
  }
}
