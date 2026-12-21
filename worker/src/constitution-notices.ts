import { sendEmail } from './email';
import { allowBulkEmails } from './email-limits';
import type { Env } from './env';
import {
  commit,
  findDocuments,
  getDocument,
  getDocuments,
  SERVER_TIME,
  WriteBatch,
} from './firestore';
import {
  CONSTITUTION_INDEX,
  CONSTITUTION_NOTICES,
  type ConstitutionIndex,
  type ConstitutionNotice,
  type ConstitutionVersionSummary,
  MEMBERS,
  type MemberProfile,
  USERS,
} from './model';
import { continueTask, type JobMessage, type JobRun, type Task, type TaskResult } from './tasks';

// Telling the members of each new version of the constitution (FR-6.7, NKB-704). Every approved
// member who has not accepted the version yet is emailed once, with its summary of changes and
// never its text. Gmail allows the shared account about 500 emails a day, so at most
// BULK_EMAILS_PER_DAY (email.ts) go each day: publishing starts the task at once, and the daily
// job carries on with the rest until everyone has been told. Push comes with the notification
// service (NKB-509 to NKB-511), which this should then send through, with email as its backup
// (FR-4.18).

/** Emails sent in one queued step, well within an invocation's subrequest limit. */
export const NOTICES_PER_STEP = 10;

/** Who is left to email in this run, passed from one step to the next. */
interface NoticeStep {
  versionId: string;
  uids: string[];
}

export const constitutionNoticeTask: Task = {
  name: 'notifyConstitution',
  run: (env, run) => startNotices(env, run),
  step: (env, run, step) => notifyBatch(env, run, step as NoticeStep),
};

/**
 * Starts telling the members of a version just published, without waiting for the daily job.
 * Publishing stands even if this fails: the daily job starts it then.
 */
export async function queueConstitutionNotices(env: Env): Promise<void> {
  const message: JobMessage = {
    type: 'task',
    schedule: 'daily',
    task: constitutionNoticeTask.name,
    scheduledTime: Date.now(),
  };
  try {
    await env.JOBS.send(message);
  } catch (cause) {
    console.error('Constitution notices not queued; the daily job will send them', {
      error: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

/** Whether the member is still to be told of the version. */
function due(member: Partial<MemberProfile> | null, versionId: string): boolean {
  return (
    member?.status === 'active' &&
    member.constitutionVersionId !== versionId &&
    member.constitutionNotifiedVersionId !== versionId
  );
}

async function startNotices(env: Env, run: JobRun): Promise<TaskResult> {
  const index = (await getDocument(env, CONSTITUTION_INDEX)) as ConstitutionIndex | null;
  if (!index) {
    return;
  }
  const version = index.current;
  const noticePath = `${CONSTITUTION_NOTICES}/${version.id}`;
  if (await getDocument(env, noticePath)) {
    // Everyone has been told of it already.
    return;
  }

  // One read per approved member, but only on days when someone is still to be told.
  const members = await findDocuments(env, MEMBERS, 'status', 'active');
  const uids = [...members]
    .filter(([, member]) => due(member as Partial<MemberProfile>, version.id))
    .map(([uid]) => uid)
    .sort();
  if (uids.length === 0) {
    const batch = new WriteBatch();
    batch.set(noticePath, {
      version: version.version,
      finishedAt: SERVER_TIME,
    } satisfies Record<keyof ConstitutionNotice, unknown>);
    await commit(env, batch);
    console.log('Constitution notices finished', { versionId: version.id });
    return;
  }

  const allowed = await allowBulkEmails(env, uids.length, Date.now());
  console.log('Constitution notices to send', {
    versionId: version.id,
    due: uids.length,
    today: allowed,
  });
  if (allowed === 0) {
    // Today's bulk emails are used up; the daily job carries on tomorrow.
    return;
  }
  return notifyBatch(env, run, { versionId: version.id, uids: uids.slice(0, allowed) });
}

/**
 * Emails the next few members, records each one emailed, then queues the rest. A step that could
 * send to no one, as when Gmail is down, is retried; one that reached some goes on, and those it
 * missed are still due, so the next daily run tries them again. A newer version published
 * meanwhile ends the run, as its own run tells everyone of it.
 */
async function notifyBatch(env: Env, run: JobRun, step: NoticeStep): Promise<TaskResult> {
  const batch = step.uids.slice(0, NOTICES_PER_STEP);
  const rest = step.uids.slice(NOTICES_PER_STEP);
  const [index, ...records] = await getDocuments(env, [
    CONSTITUTION_INDEX,
    ...batch.flatMap((uid) => [`${MEMBERS}/${uid}`, `${USERS}/${uid}`]),
  ]);
  const version = (index as ConstitutionIndex | null)?.current;
  if (version?.id !== step.versionId) {
    console.log('Constitution notices stopped: a newer version was published', {
      versionId: step.versionId,
    });
    return;
  }

  const sent = new WriteBatch();
  let failed = 0;
  for (const [i, uid] of batch.entries()) {
    const member = records[2 * i] as Partial<MemberProfile> | null;
    const email = records[2 * i + 1]?.['email'];
    // Approved, deactivated or deleted since the run started, or with no email to send to.
    if (!due(member, version.id) || typeof email !== 'string' || email === '') {
      continue;
    }
    if (await notify(env, email, member!, version)) {
      sent.update(`${MEMBERS}/${uid}`, { constitutionNotifiedVersionId: version.id });
    } else {
      failed++;
    }
  }
  if (sent.writes.length > 0) {
    await commit(env, sent);
  }
  if (failed > 0 && sent.writes.length === 0) {
    // Retried with growing delays.
    throw new Error(`${failed} constitution notice(s) could not be sent`);
  }
  return rest.length > 0 ? continueTask(env, run, { ...step, uids: rest }) : undefined;
}

async function notify(
  env: Env,
  email: string,
  member: Partial<MemberProfile>,
  version: ConstitutionVersionSummary,
): Promise<boolean> {
  try {
    await sendEmail(env, { email }, 'constitutionUpdated', {
      firstName: (member.firstNames ?? '').split(' ')[0],
      version: version.version,
      summary: version.summary,
      appUrl: env.APP_URL,
    });
    return true;
  } catch {
    // sendEmail has logged why.
    return false;
  }
}
