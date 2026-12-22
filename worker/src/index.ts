import {
  createAdmin,
  deactivateAdmin,
  deleteAdmin,
  listAdmins,
  reactivateAdmin,
  setAdminRole,
} from './admins';
import {
  cancelDeletion,
  completeDeletion,
  listDeletionRequests,
  requestDeletion,
} from './account-deletion';
import { acceptConstitution, publishConstitution } from './constitution';
import { approveRegistration, listRegistrations, rejectRegistration } from './registrations';
import { preflight, withCors } from './cors';
import { deleteDevAccount, listDevAccounts } from './dev-accounts';
import { getDirectoryPhotoUrls } from './directory';
import type { Env } from './env';
import { sendEmail } from './email';
import { HttpError, json } from './http';
import { type JobMessage, queueScheduledTasks, runJobMessages } from './jobs';
import { exportMembers } from './member-export';
import { requestMentorship, respondToMentorship } from './mentorships';
import { deactivateMember, editMember, reactivateMember } from './member-records';
import { editProfile, register } from './members';
import { resetPassword, sendPasswordResetEmail, setFirstPassword } from './password-reset';
import { getPhotoDownloadUrl, getPhotoUploadUrl, servePhoto } from './photos';
import { requireAdmin } from './roles';
import { requireUser } from './auth';
import { type Account, requireAccount } from './users';
import { confirmVerification, sendVerificationEmail } from './verification';

// The app's API (NKB-114). Writes with side effects go through here; the app reads Firestore
// directly. Each endpoint starts with requireAccount, except /health, the signed photo links, the
// email verification endpoints (verification.ts) and the password reset ones (password-reset.ts).
export default {
  async fetch(request, env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return preflight(request, env);
    }
    return withCors(await handle(request, env), request, env);
  },
  // Cron Triggers and the JOBS queue (NKB-118).
  scheduled: (controller, env) => queueScheduledTasks(controller, env),
  queue: (batch, env) => runJobMessages(batch, env),
} satisfies ExportedHandler<Env, JobMessage>;

async function handle(request: Request, env: Env): Promise<Response> {
  try {
    return await route(request, env);
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.message, ...(error.code && { code: error.code }) }, error.status);
    }
    console.error('Request failed', {
      method: request.method,
      path: new URL(request.url).pathname,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
    return json({ error: 'Something went wrong' }, 500);
  }
}

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/photos/')) {
    return servePhoto(request, env);
  }
  // The development accounts page (dev-accounts.ts, NKB-214), local and staging only.
  const devAccount = /^\/v1\/dev\/accounts\/([^/]+)$/.exec(pathname);
  if (devAccount) {
    allow(request, 'DELETE');
    return deleteDevAccount(env, await requireAccount(request, env), devAccount[1]);
  }
  // FR-2.8: an admin carries out a member's deletion request (account-deletion.ts).
  const deletion = /^\/v1\/deletion-requests\/([^/]+)\/complete$/.exec(pathname);
  if (deletion) {
    allow(request, 'POST');
    return completeDeletion(env, await requireAccount(request, env), deletion[1]);
  }
  // FR-5.5: the mentor accepts or declines a mentorship request (mentorships.ts, NKB-603).
  const answer = /^\/v1\/mentorships\/([^/]+)\/(accept|decline)$/.exec(pathname);
  if (answer) {
    allow(request, 'POST');
    const account = await requireAccount(request, env);
    return respondToMentorship(request, env, account, answer[1], answer[2] === 'accept');
  }
  // FR-2.9: an admin approves or rejects a pending registration (registrations.ts).
  const decision = /^\/v1\/registrations\/([^/]+)\/(approve|reject)$/.exec(pathname);
  if (decision) {
    allow(request, 'POST');
    const account = await requireAccount(request, env);
    return decision[2] === 'approve'
      ? approveRegistration(env, account, decision[1])
      : rejectRegistration(request, env, account, decision[1]);
  }
  // FR-3.6: an admin exports the members list (member-export.ts). Before the member routes, whose
  // pattern "export" would fit.
  if (pathname === '/v1/members/export') {
    allow(request, 'POST');
    return exportMembers(request, env, await requireAccount(request, env));
  }
  // FR-3.8: an admin edits a member's record (PATCH), or deactivates or reactivates them (POST
  // to .../deactivate or .../reactivate), at /v1/members/{uid} (member-records.ts).
  const member = /^\/v1\/members\/([^/]+)(?:\/(deactivate|reactivate))?$/.exec(pathname);
  if (member) {
    if (member[2]) {
      allow(request, 'POST');
      const account = await requireAccount(request, env);
      return member[2] === 'deactivate'
        ? deactivateMember(env, account, member[1])
        : reactivateMember(env, account, member[1]);
    }
    allow(request, 'PATCH');
    return editMember(request, env, await requireAccount(request, env), member[1]);
  }
  const admin = /^\/v1\/admins\/([^/]+)(?:\/(deactivate|reactivate))?$/.exec(pathname);
  if (admin) {
    // User IDs are letters and digits only (FIREBASE_UID), so there is nothing to decode.
    return manageAdmin(request, env, admin[1], admin[2]);
  }
  switch (pathname) {
    case '/health':
      allow(request, 'GET');
      return json({ ok: true });
    case '/v1/me': {
      // The app calls this after every sign-in, which also creates a new account's users record,
      // and while it is in use, which keeps the sign-in from expiring (sessions.ts).
      allow(request, 'GET');
      const { uid, role, session } = await requireAccount(request, env);
      return json({ uid, role, session });
    }
    case '/v1/email/verification':
      // Before the address is verified, so it checks the sign-in only (verification.ts).
      allow(request, 'POST');
      return sendVerificationEmail(env, await requireUser(request, env));
    case '/v1/email/verify':
      // From the emailed link, which is the permission; no sign-in.
      allow(request, 'POST');
      return confirmVerification(request, env);
    case '/v1/password/reset-link':
      // For someone who cannot log in; no sign-in.
      allow(request, 'POST');
      return sendPasswordResetEmail(request, env);
    case '/v1/password/reset':
      // From the emailed link, which is the permission; no sign-in.
      allow(request, 'POST');
      return resetPassword(request, env);
    case '/v1/password/set':
      // From the link a new admin is emailed (admins.ts), which is the permission; no sign-in.
      allow(request, 'POST');
      return setFirstPassword(request, env);
    case '/v1/admins':
      // FR-1.6: a Primary Admin lists the admin accounts and creates them.
      if (request.method === 'GET') {
        return listAdmins(env, await requireAccount(request, env));
      }
      allow(request, 'POST');
      return createAdmin(request, env, await requireAccount(request, env));
    case '/v1/account/deletion-request':
      // FR-2.8: the caller asks for their account to be deleted (POST), or changes their mind.
      if (request.method === 'DELETE') {
        return cancelDeletion(env, await requireAccount(request, env));
      }
      allow(request, 'POST');
      return requestDeletion(env, await requireAccount(request, env));
    case '/v1/deletion-requests':
      allow(request, 'GET');
      return listDeletionRequests(env, await requireAccount(request, env));
    case '/v1/registrations':
      // FR-2.9: the pending registrations, with possible duplicates (FR-2.6).
      allow(request, 'GET');
      return listRegistrations(env, await requireAccount(request, env));
    case '/v1/registration':
      allow(request, 'POST');
      return register(request, env, await requireAccount(request, env));
    case '/v1/constitution':
      // FR-6.4: an admin publishes a new version (constitution.ts).
      allow(request, 'POST');
      return publishConstitution(request, env, await requireAccount(request, env));
    case '/v1/constitution/accept':
      // FR-6.9, FR-6.11: a member or admin accepts the current version (constitution.ts).
      allow(request, 'POST');
      return acceptConstitution(request, env, await requireAccount(request, env));
    case '/v1/profile':
      allow(request, 'PATCH');
      return editProfile(request, env, await requireAccount(request, env));
    case '/v1/photos/upload-url':
      allow(request, 'POST');
      return getPhotoUploadUrl(request, env, await requireAccount(request, env));
    case '/v1/photos/download-url':
      allow(request, 'POST');
      return getPhotoDownloadUrl(request, env, await requireAccount(request, env));
    case '/v1/mentorships':
      // FR-5.4, FR-5.10: a member asks another to be their mentor (mentorships.ts, NKB-602).
      allow(request, 'POST');
      return requestMentorship(request, env, await requireAccount(request, env));
    case '/v1/directory/photo-urls':
      // FR-5.2: photos for the mentor directory (directory.ts, NKB-601).
      allow(request, 'POST');
      return getDirectoryPhotoUrls(request, env, await requireAccount(request, env));
    case '/v1/dev/accounts':
      allow(request, 'GET');
      return listDevAccounts(env, await requireAccount(request, env));
    case '/v1/email/test':
      allow(request, 'POST');
      return sendTestEmail(env, await requireAccount(request, env));
    default:
      throw new HttpError(404, 'Not found');
  }
}

// FR-1.6, FR-1.7: a Primary Admin changes another admin's role (PATCH), deactivates or
// reactivates them (POST to .../deactivate or .../reactivate) or deletes them (DELETE), at
// /v1/admins/{uid}.
async function manageAdmin(
  request: Request,
  env: Env,
  uid: string,
  action: string | undefined,
): Promise<Response> {
  if (action) {
    allow(request, 'POST');
    const account = await requireAccount(request, env);
    return action === 'deactivate'
      ? deactivateAdmin(env, account, uid)
      : reactivateAdmin(env, account, uid);
  }
  if (request.method === 'DELETE') {
    return deleteAdmin(env, await requireAccount(request, env), uid);
  }
  allow(request, 'PATCH');
  return setAdminRole(request, env, await requireAccount(request, env), uid);
}

// FR-4.14: an admin sends themselves a test email, which also checks the email set-up.
async function sendTestEmail(env: Env, user: Account): Promise<Response> {
  requireAdmin(user);
  if (!user.email) {
    throw new HttpError(400, 'Your account has no email address');
  }
  try {
    await sendEmail(env, { email: user.email }, 'testNotification', {
      name: 'there',
      settingsUrl: `${env.APP_URL}/settings`,
    });
  } catch {
    // sendEmail has logged why.
    throw new HttpError(502, 'The email could not be sent');
  }
  return json({ sentTo: user.email });
}

function allow(request: Request, method: string): void {
  if (request.method !== method) {
    throw new HttpError(405, 'Method not allowed');
  }
}
