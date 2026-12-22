import { recordAudit } from './audit';
import { unlistFromIndex } from './directory';
import { sendEmail } from './email';
import type { Env } from './env';
import { deleteAccount, FIREBASE_UID } from './firebase-auth';
import {
  commit,
  FirestoreError,
  findDocuments,
  getDocument,
  getDocuments,
  SERVER_TIME,
  WriteBatch,
} from './firestore';
import { HttpError, json } from './http';
import {
  DELETION_REQUESTS,
  type DeletionRequest,
  DIRECTORY,
  EMAIL_VERIFICATIONS,
  MEMBERS,
  MENTORSHIPS,
  type MemberProfile,
  type MemberStatus,
  PASSWORD_RESETS,
  SESSIONS,
  USERS,
} from './model';
import { isAdmin, requireAdmin, requireRecentSignIn } from './roles';
import type { Account } from './users';

// Deleting a member's account and data (FR-2.8, NKB-309). The member asks, and an admin carries
// it out within 30 days, as the privacy notice promises; the member can cancel until then.

/**
 * Every document kept about an account, each with the account's user ID as its ID. Add any new
 * per-account collection here, so deletion removes it too.
 */
export const ACCOUNT_COLLECTIONS = [
  USERS,
  MEMBERS,
  DIRECTORY,
  SESSIONS,
  EMAIL_VERIFICATIONS,
  PASSWORD_RESETS,
  DELETION_REQUESTS,
] as const;

/**
 * Deletes an account's login, every document in ACCOUNT_COLLECTIONS and its photos, recording
 * the deletion in the audit log with the given details, which must not be personal data. The
 * login goes first, so the account cannot sign in and write again meanwhile; a failure after it
 * can be retried, as deleting what is already gone succeeds.
 *
 * The member's mentorship requests go too, those they sent and those sent to them (NKB-602), as
 * they hold the member's words and say who they asked. Still to come: the birthday event in the
 * executives' calendar (FR-4.4, NKB-502).
 */
export async function eraseAccount(
  env: Env,
  actor: Account,
  uid: string,
  action: 'member.delete' | 'account.devDelete',
  details?: Record<string, string | null>,
): Promise<void> {
  await deleteAccount(env, uid);
  const [asMentee, asMentor] = await Promise.all([
    findDocuments(env, MENTORSHIPS, 'menteeUid', uid),
    findDocuments(env, MENTORSHIPS, 'mentorUid', uid),
  ]);
  const batch = new WriteBatch();
  for (const collection of ACCOUNT_COLLECTIONS) {
    batch.delete(`${collection}/${uid}`);
  }
  for (const id of new Set([...asMentee.keys(), ...asMentor.keys()])) {
    batch.delete(`${MENTORSHIPS}/${id}`);
  }
  // The directory entry above, and its copy in the index (NKB-601).
  unlistFromIndex(batch, uid);
  recordAudit(batch, actor, action, { type: 'member', id: uid }, details);
  await commit(env, batch);

  const photos = await env.PHOTOS.list({ prefix: `photos/${uid}/` });
  await Promise.all(photos.keys.map(({ name }) => env.PHOTOS.delete(name)));
}

/**
 * POST /v1/account/deletion-request: the caller asks for their account and data to be deleted.
 * Asking again changes nothing, even twice at once: the request is created only if there is none,
 * so the first time stands. Admin accounts are deleted by a Primary Admin instead (FR-1.6).
 */
export async function requestDeletion(env: Env, account: Account): Promise<Response> {
  if (isAdmin(account)) {
    throw new HttpError(403, 'Admin accounts are deleted by a Primary Admin');
  }
  const path = `${DELETION_REQUESTS}/${account.uid}`;
  const request: Omit<DeletionRequest, 'requestedAt'> = {
    status: 'requested',
    email: account.email,
  };
  const batch = new WriteBatch();
  batch.create(path, { ...request, requestedAt: SERVER_TIME });
  let created = true;
  try {
    await commit(env, batch);
  } catch (error) {
    if (!(error instanceof FirestoreError && error.status === 'ALREADY_EXISTS')) {
      throw error;
    }
    created = false;
  }
  const saved = await getDocument(env, path);
  return json({ requestedAt: saved?.['requestedAt'] ?? null }, created ? 201 : 200);
}

/** DELETE /v1/account/deletion-request: the caller changes their mind before it is carried out. */
export async function cancelDeletion(env: Env, account: Account): Promise<Response> {
  const batch = new WriteBatch();
  batch.delete(`${DELETION_REQUESTS}/${account.uid}`);
  await commit(env, batch);
  return new Response(null, { status: 204 });
}

/** A request as GET /v1/deletion-requests lists it. */
export interface DeletionRequestSummary {
  uid: string;
  email: string | null;
  /** From the profile; null for an account that never registered. */
  name: string | null;
  status: MemberStatus | null;
  requestedAt: Date;
}

/** GET /v1/deletion-requests: every request waiting for an admin, oldest first. */
export async function listDeletionRequests(env: Env, admin: Account): Promise<Response> {
  requireAdmin(admin);
  const requests = [...(await findDocuments(env, DELETION_REQUESTS, 'status', 'requested'))];
  const profiles = await getDocuments(
    env,
    requests.map(([uid]) => `${MEMBERS}/${uid}`),
  );
  const summaries = requests.map(([uid, fields], i): DeletionRequestSummary => {
    const request = fields as unknown as DeletionRequest;
    const profile = profiles[i] as MemberProfile | null;
    return {
      uid,
      email: request.email,
      name: profile ? `${profile.firstNames} ${profile.surname}` : null,
      status: profile?.status ?? null,
      requestedAt: request.requestedAt,
    };
  });
  summaries.sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  return json({ requests: summaries });
}

/**
 * POST /v1/deletion-requests/{uid}/complete: an admin carries out a member's request, deleting
 * the account and everything kept about it (eraseAccount), then tells the member by email. It
 * cannot be undone, so it needs a recent sign-in (NKB-213). The audit entry names the admin and
 * the account's user ID only: no personal data remains.
 */
export async function completeDeletion(env: Env, admin: Account, uid: string): Promise<Response> {
  requireAdmin(admin);
  if (!FIREBASE_UID.test(uid)) {
    throw new HttpError(404, 'There is no such request');
  }
  const [request, user, profile] = (await getDocuments(env, [
    `${DELETION_REQUESTS}/${uid}`,
    `${USERS}/${uid}`,
    `${MEMBERS}/${uid}`,
  ])) as [DeletionRequest | null, { role?: string } | null, MemberProfile | null];
  if (!request) {
    throw new HttpError(404, 'There is no such request');
  }
  // Only members ask through here; an admin's account is the Primary Admin's to delete.
  if (user?.role && user.role !== 'member') {
    throw new HttpError(403, 'Admin accounts are deleted by a Primary Admin');
  }
  requireRecentSignIn(admin);

  await eraseAccount(env, admin, uid, 'member.delete');

  let emailed = false;
  if (request.email) {
    try {
      await sendEmail(env, { email: request.email }, 'accountDeleted', {
        firstName: profile?.firstNames.split(' ')[0],
      });
      emailed = true;
    } catch {
      // sendEmail has logged why; the deletion stands.
    }
  }
  return json({ uid, deleted: true, emailed });
}
