import { recordAudit } from './audit';
import type { Env } from './env';
import { deleteAccount, FIREBASE_UID, listAccounts, lookupAccount } from './firebase-auth';
import { commit, findDocuments, WriteBatch } from './firestore';
import { HttpError, json } from './http';
import {
  DIRECTORY,
  EMAIL_VERIFICATIONS,
  MEMBERS,
  PASSWORD_RESETS,
  type Role,
  SESSIONS,
  USERS,
} from './model';
import { ADMIN_ROLES, requirePrimaryAdmin } from './roles';
import type { Account } from './users';

/**
 * The development accounts page (NKB-214): a Primary Admin lists every account and deletes any
 * other, to tidy up test accounts while Nkabom is being built. Only where DEV_TOOLS is "on" (local
 * development and staging, wrangler.jsonc); production answers 404, as if it did not exist. Remove
 * it, or leave it off, before launch.
 */

/** An account as GET /v1/dev/accounts lists it. */
export interface DevAccountSummary {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  disabled: boolean;
  providers: string[];
  createdAt: number | null;
  lastLoginAt: number | null;
  /** Its role, or null for an account with no users record yet (it has not opened the app). */
  role: Role | null;
  /** The Primary Admin viewing the page, who cannot delete their own account here. */
  self: boolean;
}

function requireDevTools(env: Env): void {
  if (env.DEV_TOOLS !== 'on') {
    throw new HttpError(404, 'Not found');
  }
}

/** GET /v1/dev/accounts: every account, newest first. */
export async function listDevAccounts(env: Env, actor: Account): Promise<Response> {
  requireDevTools(env);
  requirePrimaryAdmin(actor);
  const [accounts, members, ...admins] = await Promise.all([
    listAccounts(env),
    findDocuments(env, USERS, 'role', 'member'),
    ...ADMIN_ROLES.map((role) => findDocuments(env, USERS, 'role', role)),
  ]);
  const roles = new Map<string, Role>();
  for (const found of [members, ...admins]) {
    for (const [uid, record] of found) {
      roles.set(uid, record['role'] as Role);
    }
  }
  const summaries: DevAccountSummary[] = accounts
    .map((account) => ({
      ...account,
      role: roles.get(account.uid) ?? null,
      self: account.uid === actor.uid,
    }))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return json({ accounts: summaries });
}

/**
 * DELETE /v1/dev/accounts/{uid}: deletes the account's login and everything kept about it: its
 * users, members, directory, session and email records, and its photos. The audit log keeps an
 * entry of the deletion.
 */
export async function deleteDevAccount(env: Env, actor: Account, uid: string): Promise<Response> {
  requireDevTools(env);
  requirePrimaryAdmin(actor);
  if (!FIREBASE_UID.test(uid)) {
    throw new HttpError(404, 'No such account');
  }
  if (uid === actor.uid) {
    throw new HttpError(403, 'You cannot delete your own account here.');
  }
  const account = await lookupAccount(env, uid);
  await deleteAccount(env, uid);

  const batch = new WriteBatch();
  for (const collection of [
    USERS,
    MEMBERS,
    DIRECTORY,
    SESSIONS,
    EMAIL_VERIFICATIONS,
    PASSWORD_RESETS,
  ]) {
    batch.delete(`${collection}/${uid}`);
  }
  recordAudit(
    batch,
    actor,
    'account.devDelete',
    { type: 'member', id: uid },
    {
      email: account?.email ?? null,
    },
  );
  await commit(env, batch);

  const photos = await env.PHOTOS.list({ prefix: `photos/${uid}/` });
  await Promise.all(photos.keys.map(({ name }) => env.PHOTOS.delete(name)));
  return json({ uid, deleted: true });
}
