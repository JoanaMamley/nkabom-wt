import { autoId } from './audit';
import type { Env } from './env';
import { FIREBASE_UID } from './firebase-auth';
import { type Fields, runTransaction, SERVER_TIME } from './firestore';
import { HttpError, json, readJson } from './http';
import {
  DIRECTORY,
  MAX_MENTORSHIP_MESSAGE,
  MAX_PENDING_REQUESTS,
  MAX_RESPONSE_NOTE,
  MENTORSHIPS,
  type Mentorship,
  RESEND_AFTER_DECLINE_DAYS,
} from './model';
import type { Account } from './users';

// Mentorship requests (FR-5.4, FR-5.5, FR-5.10, NKB-602, NKB-603). Every limit is checked here, in
// the transaction that creates or answers the request, so no app or second tab can get round it.
// Cancelling and ending come with NKB-605.

const DAY_MS = 24 * 60 * 60 * 1000;

/** A day as members read it, such as 21 January 2027, in UTC, which is also Ghana time. */
function day(time: number): string {
  return new Date(time).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * POST /v1/mentorships with { mentorUid, message }: the caller asks another member to be their
 * mentor. Both must be approved members, with a directory entry (FR-5.1). Refused with 409 when
 * the caller already has a mentor, already has MAX_PENDING_REQUESTS waiting, already has a
 * request or mentorship with this member either way round, or was declined by them less than
 * RESEND_AFTER_DECLINE_DAYS ago (FR-5.10). Answers 201 with the new request's ID.
 */
export async function requestMentorship(
  request: Request,
  env: Env,
  account: Account,
  now = Date.now(),
): Promise<Response> {
  const { mentorUid, message: rawMessage, ...rest } = await readJson(request);
  const unknown = Object.keys(rest)[0];
  if (unknown) {
    throw new HttpError(400, `${unknown} cannot be set`);
  }
  if (typeof mentorUid !== 'string' || !FIREBASE_UID.test(mentorUid)) {
    throw new HttpError(400, 'Say who you are asking');
  }
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (message.length < 1 || message.length > MAX_MENTORSHIP_MESSAGE) {
    throw new HttpError(400, `Your message must be 1 to ${MAX_MENTORSHIP_MESSAGE} characters`);
  }
  if (mentorUid === account.uid) {
    throw new HttpError(400, 'You cannot ask yourself');
  }

  const id = await runTransaction(env, async (tx) => {
    const [mine, theirs] = await tx.getAll(
      `${DIRECTORY}/${account.uid}`,
      `${DIRECTORY}/${mentorUid}`,
    );
    if (!mine) {
      throw new HttpError(403, 'Only approved members can ask for a mentor');
    }
    if (!theirs) {
      throw new HttpError(404, 'That member is not in the directory');
    }
    // The caller's requests as a mentee, and the other member's, to see whether the caller is
    // already their mentor or has been asked by them.
    const [asMentee, theirRequests] = await Promise.all([
      tx.find(MENTORSHIPS, 'menteeUid', account.uid),
      tx.find(MENTORSHIPS, 'menteeUid', mentorUid),
    ]);
    checkLimits(
      [...asMentee.values()] as Fields[] as unknown as Mentorship[],
      [...theirRequests.values()] as Fields[] as unknown as Mentorship[],
      account.uid,
      mentorUid,
      now,
    );

    const created = autoId();
    tx.create(`${MENTORSHIPS}/${created}`, {
      menteeUid: account.uid,
      mentorUid,
      message,
      status: 'pending',
      requestedAt: SERVER_TIME,
    });
    return created;
  });

  return json({ id, status: 'pending' }, 201);
}

/**
 * Throws the 409 for the first FR-5.10 limit the request would break: asMentee are the caller's
 * own requests, theirRequests the other member's.
 */
export function checkLimits(
  asMentee: readonly Mentorship[],
  theirRequests: readonly Mentorship[],
  menteeUid: string,
  mentorUid: string,
  now: number,
): void {
  if (asMentee.some(({ status }) => status === 'accepted')) {
    throw new HttpError(409, 'You already have a mentor');
  }
  const open = ({ status }: Mentorship) => status === 'pending' || status === 'accepted';
  if (asMentee.some((past) => past.mentorUid === mentorUid && open(past))) {
    throw new HttpError(409, 'You have already asked this member');
  }
  if (asMentee.filter(({ status }) => status === 'pending').length >= MAX_PENDING_REQUESTS) {
    throw new HttpError(
      409,
      'You already have a request waiting for an answer. You can ask someone else once it is answered.',
    );
  }
  if (theirRequests.some((other) => other.mentorUid === menteeUid && open(other))) {
    throw new HttpError(409, 'This member has asked you to be their mentor, or you already are');
  }
  const waitUntil = asMentee
    .filter((past) => past.mentorUid === mentorUid && past.status === 'declined' && past.declinedAt)
    .map((past) => past.declinedAt!.getTime() + RESEND_AFTER_DECLINE_DAYS * DAY_MS)
    .reduce((latest, time) => Math.max(latest, time), 0);
  if (waitUntil > now) {
    throw new HttpError(
      409,
      `This member declined your last request. You can ask them again from ${day(waitUntil)}.`,
      'declined-recently',
    );
  }
}

/** What an answer leaves a request as, for the 409 when it is no longer waiting. */
const ANSWERED: Record<string, string> = {
  accepted: 'You have already accepted this request',
  declined: 'You have already declined this request',
  cancelled: 'This request was cancelled',
  ended: 'This mentorship has ended',
};

/**
 * POST /v1/mentorships/{id}/accept or /decline with { note? }: the mentor answers a request, with
 * an optional note of up to MAX_RESPONSE_NOTE characters that the mentee reads (FR-5.5). Only the
 * mentor named on the request may answer it, and only while it is pending: once answered, the
 * status cannot change again here (409). Accepting also needs the mentee still in the directory
 * and without a mentor. Answers 200 with the request's ID and new status.
 */
export async function respondToMentorship(
  request: Request,
  env: Env,
  account: Account,
  id: string,
  accept: boolean,
): Promise<Response> {
  const { note: rawNote, ...rest } = await readJson(request);
  const unknown = Object.keys(rest)[0];
  if (unknown) {
    throw new HttpError(400, `${unknown} cannot be set`);
  }
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== 'string') {
    throw new HttpError(400, 'Your note must be text');
  }
  const note = (rawNote ?? '').trim();
  if (note.length > MAX_RESPONSE_NOTE) {
    throw new HttpError(400, `Your note must be at most ${MAX_RESPONSE_NOTE} characters`);
  }
  // Request IDs are letters and digits (autoId), as user IDs are.
  if (!FIREBASE_UID.test(id)) {
    throw new HttpError(404, 'There is no such request');
  }

  const status = accept ? 'accepted' : 'declined';
  await runTransaction(env, async (tx) => {
    const [found, mine] = await tx.getAll(`${MENTORSHIPS}/${id}`, `${DIRECTORY}/${account.uid}`);
    const mentorship = found as unknown as Mentorship | null;
    // Someone else's request is answered as if it did not exist, so its ID tells nothing.
    if (!mentorship || mentorship.mentorUid !== account.uid) {
      throw new HttpError(404, 'There is no such request');
    }
    if (!mine) {
      throw new HttpError(403, 'Only approved members can answer requests');
    }
    if (mentorship.status !== 'pending') {
      throw new HttpError(
        409,
        ANSWERED[mentorship.status] ?? 'This request has already been answered',
        'already-answered',
      );
    }
    if (accept) {
      const [mentee] = await tx.getAll(`${DIRECTORY}/${mentorship.menteeUid}`);
      if (!mentee) {
        throw new HttpError(409, 'This member is no longer in the directory');
      }
      // A mentee has one mentor. Sending checks it too; this holds even if that changes.
      const asMentee = await tx.find(MENTORSHIPS, 'menteeUid', mentorship.menteeUid);
      if ([...asMentee.values()].some((other) => other['status'] === 'accepted')) {
        throw new HttpError(409, 'This member already has a mentor');
      }
    }
    tx.update(`${MENTORSHIPS}/${id}`, {
      status,
      respondedAt: SERVER_TIME,
      [accept ? 'acceptedAt' : 'declinedAt']: SERVER_TIME,
      ...(note ? { responseNote: note } : {}),
    });
  });

  return json({ id, status });
}
