// Firestore data model (NKB-103). The Worker is the only writer of these collections and checks
// these shapes before writing; firestore.rules decides who can read them. The rules tests in
// tests/ use the names from here.

export const USERS = 'users';
export const MEMBERS = 'members';
export const DIRECTORY = 'directory';
export const DIRECTORY_INDEX_COLLECTION = 'directoryIndex';
/** directoryIndex/all: every directory entry in one document (DirectoryIndex). */
export const DIRECTORY_INDEX = `${DIRECTORY_INDEX_COLLECTION}/all`;
export const AUDIT_LOG = 'auditLog';
export const JOB_STATUS = 'jobStatus';
export const EMAIL_VERIFICATIONS = 'emailVerifications';
export const PASSWORD_RESETS = 'passwordResets';
export const SESSIONS = 'sessions';
export const DELETION_REQUESTS = 'deletionRequests';
export const CONSTITUTION = 'constitution';
export const CONSTITUTION_VERSIONS = 'constitutionVersions';
export const CONSTITUTION_NOTICES = 'constitutionNotices';
export const BULK_EMAILS = 'bulkEmails';
export const MENTORSHIPS = 'mentorships';
/** constitution/current: the current version and the list of every version (ConstitutionIndex). */
export const CONSTITUTION_INDEX = `${CONSTITUTION}/current`;

// FR-1.5: a Primary Admin is an admin who can also manage admin accounts.
export const ROLES = ['member', 'admin', 'primaryAdmin'] as const;
export type Role = (typeof ROLES)[number];

// NKB-209: an admin account is active until a Primary Admin deactivates it. Members' records have
// no status here: theirs is in members/{uid}.
export const ACCOUNT_STATUSES = ['active', 'deactivated'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const MEMBER_STATUSES = ['pending', 'active', 'rejected', 'deactivated'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

// FR-2.1 "Status: Student or Graduate/Working", named stage so it is not confused with status.
export const STAGES = ['student', 'graduate'] as const;
export type Stage = (typeof STAGES)[number];

// FR-2.2: graduation year from 1990 to the current year + 8.
export const MIN_GRADUATION_YEAR = 1990;
export const MAX_YEARS_TO_GRADUATION = 8;

// FR-2.3: accepted photo types with the file extension each is stored under, and the size limit.
export const PHOTO_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type PhotoType = keyof typeof PHOTO_TYPES;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * users/{uid}: one per Firebase Auth account, created by the Worker on the account's first call
 * (requireAccount in users.ts).
 */
export interface UserRecord {
  role: Role;
  email: string | null;
  /**
   * An admin's name and the Google account for the birthday calendar (FR-1.6), given when the
   * admin is created (scripts/create-primary-admin.mjs for the first, NKB-208 for the rest).
   * Members have neither: their name is in members/{uid}.
   */
  name?: string;
  calendarEmail?: string;
  /**
   * Missing means active. A deactivated admin is refused by the Worker and the rules at once, and
   * their Firebase account is disabled (NKB-209). Reactivating sets it back to active.
   */
  status?: AccountStatus;
  /**
   * When the admin was told of the first Google sign-in to their account (NKB-213, users.ts), so
   * they are told only once.
   */
  googleSignInNoticeAt?: Date;
  /** When the admin was last deactivated, kept after a reactivation. */
  deactivatedAt?: Date;
  reactivatedAt?: Date;
  /**
   * The constitution version an admin last accepted (FR-6.11, NKB-703), as members' are kept in
   * members/{uid}: admins have no profile. The developer decided admins are held to it as members
   * are, so until they accept the current version they see only it. Publishing a version records
   * it as accepted by the admin who published it.
   */
  constitutionVersionId?: string;
  constitutionVersion?: string;
  constitutionAcceptedAt?: Date;
  createdAt: Date;
}

/**
 * sessions/{uid}: when each of the account's sign-ins last called the Worker (NKB-205), keyed by
 * the sign-in's time in seconds (the ID token's auth_time). Sign-ins idle for longer than any
 * role allows are removed as others are written (sessions.ts).
 */
export interface SessionRecord {
  signIns: Record<string, Date>;
}

/**
 * members/{uid}: a member's profile (FR-2.1). Using the user ID as the document ID means a user
 * can have only one profile (FR-2.6).
 */
export interface MemberProfile {
  firstNames: string;
  surname: string;
  /** YYYY-MM-DD. A calendar date, not a Timestamp, so no time zone can shift the birthday. */
  dateOfBirth: string;
  stage: Stage;
  /** Course of study for a student, occupation for a graduate. */
  courseOrOccupation: string;
  graduationYear: number;
  /** Key in the private PHOTOS KV namespace, photos/{uid}/{uuid}.{ext} (NKB-115). Never a URL. */
  photoPath: string;
  status: MemberStatus;
  /**
   * When the member ticked their consent to the privacy notice at registration (FR-2.7). Every
   * registration has it; the app shows a record without it as not yet agreed.
   */
  privacyConsentAt?: Date;
  /**
   * The constitution version the member accepted (FR-6.8): its document ID in
   * constitutionVersions, its version number as published, and when. Missing for a member who
   * has not accepted one yet. Accepting a later version replaces them (NKB-703).
   */
  constitutionVersionId?: string;
  constitutionVersion?: string;
  constitutionAcceptedAt?: Date;
  /**
   * The constitution version the member was last emailed about (FR-6.7, NKB-704), so each approved
   * member is told of each version once. Missing for a member never emailed about one.
   */
  constitutionNotifiedVersionId?: string;
  /**
   * When an admin approved or rejected the registration (FR-2.9, NKB-307). The retention job
   * (NKB-707) deletes rejected registrations a set time after rejectedAt.
   */
  approvedAt?: Date;
  rejectedAt?: Date;
  /**
   * When an admin last deactivated or reactivated the member (FR-3.8, NKB-402), each kept after
   * the other.
   */
  deactivatedAt?: Date;
  reactivatedAt?: Date;
  /** Registration date (FR-3.2). */
  createdAt: Date;
  /** Last updated (FR-2.5). */
  updatedAt: Date;
}

// FR-5.2: the only profile fields other members may see. Never add date of birth or contact details.
export const DIRECTORY_FIELDS = [
  'firstNames',
  'surname',
  'photoPath',
  'courseOrOccupation',
  'graduationYear',
] as const;

/**
 * directory/{uid}: the limited profile members see in the mentor directory (FR-3.1, FR-5.2). One
 * per active member, written with each change to members/{uid} (directory.ts).
 */
export type DirectoryEntry = Pick<MemberProfile, (typeof DIRECTORY_FIELDS)[number]>;

/**
 * directoryIndex/all: every directory entry, keyed by the member's user ID (NKB-601), so the
 * mentor directory costs members one read rather than one per member: the free plan's 50,000
 * reads a day would allow only about 50 visits at 1,000 members otherwise. Written with each
 * directory entry (directory.ts). About 150 bytes a member, so 1,000 members are about 150 KB of
 * Firestore's 1 MiB a document. The tighter limit is Firestore's 40,000 index entries a document:
 * each member's map and its five fields take about 12, so the index holds about 3,300 members
 * before writes to it fail. Besides the entries it holds DIRECTORY_INDEX_BUILT, when it was
 * last built from the whole directory, a name no user ID can have, as user IDs are letters and
 * digits only.
 */
export type DirectoryIndex = Record<string, DirectoryEntry>;

/** The field of directoryIndex/all saying when it was built from the whole directory. */
export const DIRECTORY_INDEX_BUILT = '_builtAt';

// FR-5.4 to FR-5.7: a mentorship request's stages. It starts pending (NKB-602); the mentor
// accepts or declines it (NKB-603), the mentee may cancel it while pending, and either may end
// it once accepted (NKB-605).
export const MENTORSHIP_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'cancelled',
  'ended',
] as const;
export type MentorshipStatus = (typeof MENTORSHIP_STATUSES)[number];

/**
 * mentorships/{id}: one member's request to another to be their mentor, and the mentorship it
 * becomes (FR-5.4 to FR-5.7). The developer decided a request only asks to be the mentor's
 * mentee, with no topic, and that a mentee has one mentor while a mentor may have many mentees.
 * Members are named by user ID only: names and photos come from the directory.
 */
export interface Mentorship {
  menteeUid: string;
  mentorUid: string;
  /** What the mentee wrote, 1 to MAX_MENTORSHIP_MESSAGE characters (FR-5.4). */
  message: string;
  status: MentorshipStatus;
  requestedAt: Date;
  /** When the mentor accepted or declined (NKB-603). */
  respondedAt?: Date;
  /** When the mentor accepted (NKB-603). */
  acceptedAt?: Date;
  /** When the mentor declined (NKB-603), from which the mentee waits to ask again (FR-5.10). */
  declinedAt?: Date;
  /**
   * The mentor's note with their answer, 1 to MAX_RESPONSE_NOTE characters, which the mentee
   * reads (FR-5.5). Absent when they wrote none.
   */
  responseNote?: string;
}

/** FR-5.4: the longest message a request may carry. */
export const MAX_MENTORSHIP_MESSAGE = 500;

/** FR-5.5: the longest note a mentor may send with their answer. */
export const MAX_RESPONSE_NOTE = 500;

/**
 * FR-5.10: how many requests a member may have waiting for an answer at once. The developer
 * decided one, and a mentee with a mentor may send none.
 */
export const MAX_PENDING_REQUESTS = 1;

/** FR-5.10: the days a member waits after a decline before asking the same mentor again. */
export const RESEND_AFTER_DECLINE_DAYS = 30;

// FR-8.3: the admin actions the audit log records. Add new actions here.
export const AUDIT_ACTIONS = [
  'admin.login',
  'admin.googleSignIn',
  'admin.create',
  'admin.roleChange',
  'admin.deactivate',
  'admin.reactivate',
  'admin.delete',
  'account.devDelete',
  'registration.approve',
  'registration.reject',
  'member.edit',
  'member.deactivate',
  'member.reactivate',
  'member.delete',
  'members.export',
  'calendar.share',
  'calendar.unshare',
  'constitution.publish',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditTarget {
  type: 'member' | 'admin' | 'constitution';
  id: string;
}

/**
 * Extra facts about an action, such as a rejection reason. Never a member's name, date of birth,
 * photo or contact details: the target names the member by user ID, and the log outlives a
 * deleted account (NKB-309).
 */
export type AuditDetails = Record<string, string | number | boolean | null>;

/**
 * auditLog/{autoId}: one admin action (FR-8.3). Only the Worker writes entries, and nothing edits
 * or deletes them. The actor's name and email are copied in so the entry still reads correctly
 * after the admin is renamed or deleted.
 */
export interface AuditEntry {
  actor: { uid: string; name: string | null; email: string | null };
  action: AuditAction;
  /** Null for actions without one subject, such as an export. */
  target: AuditTarget | null;
  details: AuditDetails | null;
  at: Date;
}

/**
 * deletionRequests/{uid}: a member's request to delete their account and data (FR-2.8, NKB-309),
 * waiting for an admin to carry it out within 30 days, as the privacy notice promises. Written by
 * the Worker; the member can read their own. Deleted with everything else when an admin carries
 * it out, or when the member cancels.
 */
export interface DeletionRequest {
  /** Always requested: a field to query on, as the REST API lists only by a filter. */
  status: 'requested';
  requestedAt: Date;
  /** The account's email, to tell the member once it is done. */
  email: string | null;
}

// FR-2.9: the longest reason an admin may give for rejecting a registration.
export const MAX_REJECTION_REASON_LENGTH = 500;

// FR-6.4, FR-6.5: the limits on a published constitution version. The text stays well under
// Firestore's 1 MiB document limit, even in characters that take 3 bytes each.
export const MAX_CONSTITUTION_VERSION_LENGTH = 40;
export const MAX_CONSTITUTION_SUMMARY_LENGTH = 1000;
export const MAX_CONSTITUTION_TEXT_LENGTH = 300_000;

/** What constitution/current lists of each version: everything but the text. */
export interface ConstitutionVersionSummary {
  /** The document ID in constitutionVersions. */
  id: string;
  /** As the admin typed it, such as 1.0 or 2026 amendment. Unique, ignoring case. */
  version: string;
  /** YYYY-MM-DD, recorded and shown; the current version is the latest published (NKB-702). */
  effectiveDate: string;
  /** The short summary of changes (FR-6.5). */
  summary: string;
  publishedAt: Date;
  /**
   * The publishing admin's user ID, never their name or email: every logged-in account reads this
   * document, and an admin's email is not for members. The archive looks the admin up in users,
   * which only admins read, and the audit log records them in full (FR-6.6).
   */
  publishedByUid: string;
}

/**
 * constitutionVersions/{autoId}: one published version of the constitution (FR-6.4, FR-6.5), its
 * text marked up with "# " for each article and "## " for each section. Only the Worker writes
 * them, each once with create(), and nothing edits or deletes them, so earlier versions stay as
 * published. Every logged-in user can read them.
 */
export interface ConstitutionVersion extends Omit<ConstitutionVersionSummary, 'id'> {
  text: string;
}

/**
 * constitution/current: the current version, which is the latest published, and every version
 * newest first, so the app reads one small document to know both. Written in the same
 * transaction as each new version.
 */
export interface ConstitutionIndex {
  current: ConstitutionVersionSummary;
  versions: ConstitutionVersionSummary[];
}

/**
 * constitutionNotices/{versionId}: telling the approved members of a version (FR-6.7, NKB-704).
 * Written once every approved member who had not accepted the version has been emailed about it,
 * so the daily job stops looking. Only the Worker reads and writes it.
 */
export interface ConstitutionNotice {
  version: string;
  finishedAt: Date;
}

/**
 * bulkEmails/daily: how many emails sent to many members at once, such as constitution notices,
 * were allowed on one day (UTC), to keep within BULK_EMAILS_PER_DAY (email.ts). Only the Worker
 * reads and writes it.
 */
export interface BulkEmailCount {
  /** YYYY-MM-DD. */
  day: string;
  count: number;
}

export const JOB_OUTCOMES = ['succeeded', 'retrying', 'failed'] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];

/**
 * jobStatus/{schedule}-{task}: how a scheduled task's last run went (NKB-118), kept here because
 * Worker logs last only 3 days. Only the Worker writes it.
 */
export interface JobStatus {
  schedule: string;
  task: string;
  /** retrying while attempts remain, failed once they have all failed. */
  status: JobOutcome;
  /** When the trigger fired for this run. */
  scheduledTime: Date;
  finishedAt: Date;
  /** 1 for the first try, up to MAX_ATTEMPTS in jobs.ts. */
  attempt: number;
  error: string | null;
  lastSucceededAt: Date | null;
  /** Runs in a row that failed every attempt. */
  consecutiveFailures: number;
  /** When a Primary Admin was emailed about the current failures; null once a run succeeds. */
  alertedAt: Date | null;
}

/**
 * How often an account has been sent one kind of email, to limit how often it can ask
 * (email-limits.ts): emailVerifications/{uid} for verification links (NKB-202) and
 * passwordResets/{uid} for password reset links (NKB-203), each with an _all document for all
 * accounts together. Only the Worker reads and writes them.
 */
export interface EmailCount {
  /** Milliseconds since 1970, as Date.now() gives. */
  lastSentAt: number;
  /** The UTC day count applies to, as YYYY-MM-DD. */
  day: string;
  /** Emails sent on that day. */
  count: number;
}
