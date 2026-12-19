import { recordAudit } from './audit';
import { sendEmail } from './email';
import type { Env } from './env';
import { FIREBASE_UID } from './firebase-auth';
import {
  type Fields,
  findDocuments,
  findDocumentsIn,
  getDocument,
  getDocuments,
  runTransaction,
  SERVER_TIME,
} from './firestore';
import { HttpError, json, readJson } from './http';
import { changeProfile, readMember } from './members';
import {
  MAX_REJECTION_REASON_LENGTH,
  MEMBERS,
  type MemberProfile,
  type MemberStatus,
  USERS,
} from './model';
import { requireAdmin } from './roles';
import type { Account } from './users';

// Pending registrations (FR-2.6, FR-2.9, NKB-305, NKB-307): admins list them, with a warning on
// any that share a name and date of birth with another profile, and approve or reject each.

/** Another profile with the same name and date of birth, which may be the same person (FR-2.6). */
export interface PossibleDuplicate {
  uid: string;
  firstNames: string;
  surname: string;
  status: MemberStatus;
  createdAt: Date;
}

/** A pending registration as GET /v1/registrations lists it. */
export interface PendingRegistration {
  uid: string;
  email: string | null;
  firstNames: string;
  surname: string;
  dateOfBirth: string;
  stage: MemberProfile['stage'];
  courseOrOccupation: string;
  graduationYear: number;
  photoPath: string;
  createdAt: Date;
  duplicates: PossibleDuplicate[];
}

/**
 * GET /v1/registrations: every pending registration, oldest first, each with its account's email
 * and any possible duplicates. The Pending list is the source of truth (FR-2.9), so a missed
 * notification never means a missed registration. The emails come in one read and the
 * duplicates in one query per 30 birthdays, so a long list stays within the Worker's limit of 50
 * outgoing requests on the free plan.
 */
export async function listRegistrations(env: Env, admin: Account): Promise<Response> {
  requireAdmin(admin);
  const pending = [...(await findDocuments(env, MEMBERS, 'status', 'pending'))].map(
    ([uid, fields]) => ({ uid, profile: fields as unknown as MemberProfile }),
  );
  const [users, sameBirthdays] = await Promise.all([
    getDocuments(
      env,
      pending.map(({ uid }) => `${USERS}/${uid}`),
    ),
    findDocumentsIn(
      env,
      MEMBERS,
      'dateOfBirth',
      pending.map(({ profile }) => profile.dateOfBirth),
    ),
  ]);
  const registrations = pending.map(({ uid, profile }, i): PendingRegistration => {
    const email = users[i]?.['email'];
    return {
      uid,
      email: typeof email === 'string' ? email : null,
      firstNames: profile.firstNames,
      surname: profile.surname,
      dateOfBirth: profile.dateOfBirth,
      stage: profile.stage,
      courseOrOccupation: profile.courseOrOccupation,
      graduationYear: profile.graduationYear,
      photoPath: profile.photoPath,
      createdAt: profile.createdAt,
      duplicates: duplicatesAmong(uid, profile, sameBirthdays),
    };
  });
  registrations.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return json({ registrations });
}

/**
 * Of the given profiles, the others, of any status, with the same date of birth and the same
 * name, ignoring case, accents and extra spaces (FR-2.6). Only a warning: a genuine second person
 * can still be approved. Looked up when asked rather than stored, so it stays right after either
 * profile is edited.
 */
export function duplicatesAmong(
  uid: string,
  profile: Pick<MemberProfile, 'firstNames' | 'surname' | 'dateOfBirth'>,
  profiles: Map<string, Fields>,
): PossibleDuplicate[] {
  const name = fullName(profile);
  return [...profiles]
    .map(([other, fields]) => ({ other, match: fields as unknown as MemberProfile }))
    .filter(
      ({ other, match }) =>
        other !== uid && match.dateOfBirth === profile.dateOfBirth && fullName(match) === name,
    )
    .map(({ other, match }) => ({
      uid: other,
      firstNames: match.firstNames,
      surname: match.surname,
      status: match.status,
      createdAt: match.createdAt,
    }));
}

/** A name for comparing: lower case, without accents, with single spaces. */
export function fullName({ firstNames, surname }: Pick<MemberProfile, 'firstNames' | 'surname'>) {
  return `${firstNames} ${surname}`
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * POST /v1/registrations/{uid}/approve: makes the member active, which lists them in the
 * directory in the same transaction, records it in the audit log and emails the member (FR-2.9).
 */
export function approveRegistration(env: Env, admin: Account, uid: string): Promise<Response> {
  return decide(env, admin, uid, 'approve');
}

/**
 * POST /v1/registrations/{uid}/reject with an optional { reason }: marks the registration
 * rejected, records it with the reason, and emails the member the reason if one was given.
 */
export async function rejectRegistration(
  request: Request,
  env: Env,
  admin: Account,
  uid: string,
): Promise<Response> {
  requireAdmin(admin);
  const { reason } = await readJson(request);
  if (reason !== undefined && reason !== null && typeof reason !== 'string') {
    throw new HttpError(400, 'The reason must be text');
  }
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (trimmed.length > MAX_REJECTION_REASON_LENGTH) {
    throw new HttpError(
      400,
      `The reason must be at most ${MAX_REJECTION_REASON_LENGTH} characters`,
    );
  }
  return decide(env, admin, uid, 'reject', trimmed || undefined);
}

async function decide(
  env: Env,
  admin: Account,
  uid: string,
  decision: 'approve' | 'reject',
  reason?: string,
): Promise<Response> {
  requireAdmin(admin);
  if (!FIREBASE_UID.test(uid)) {
    throw new HttpError(404, 'There is no such registration');
  }
  const profile = await runTransaction(env, async (tx) => {
    const { profile, listed } = await readMember(tx, uid);
    if (!profile) {
      throw new HttpError(404, 'There is no such registration');
    }
    // Two admins at once, or a page left open: the first decision stands.
    if (profile.status !== 'pending') {
      throw new HttpError(409, 'This registration has already been decided');
    }
    const at = SERVER_TIME as unknown as Date;
    changeProfile(
      tx,
      uid,
      profile,
      listed,
      decision === 'approve'
        ? { status: 'active', approvedAt: at }
        : { status: 'rejected', rejectedAt: at },
    );
    recordAudit(
      tx,
      admin,
      decision === 'approve' ? 'registration.approve' : 'registration.reject',
      { type: 'member', id: uid },
      // The member by user ID only, never their name, so deleting their account (NKB-309) leaves
      // no personal data in the log.
      reason ? { reason } : undefined,
    );
    return profile;
  });

  // After the commit, so the decision stands even if the email fails; the page says so.
  const emailed = await emailMember(env, uid, profile, decision, reason);
  return json({ uid, status: decision === 'approve' ? 'active' : 'rejected', emailed });
}

async function emailMember(
  env: Env,
  uid: string,
  profile: MemberProfile,
  decision: 'approve' | 'reject',
  reason?: string,
): Promise<boolean> {
  try {
    const user = await getDocument(env, `${USERS}/${uid}`);
    const email = user?.['email'];
    if (typeof email !== 'string') {
      return false;
    }
    const firstName = profile.firstNames.split(' ')[0];
    if (decision === 'approve') {
      await sendEmail(env, { email }, 'registrationApproved', { firstName, appUrl: env.APP_URL });
    } else {
      await sendEmail(env, { email }, 'registrationRejected', { firstName, reason });
    }
    return true;
  } catch {
    // sendEmail has logged why.
    return false;
  }
}
