import { inject, Injectable } from '@angular/core';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';

// Mentorship requests (FR-5.4, FR-5.10, NKB-602), as the Worker keeps them in mentorships/{id}
// (worker/src/mentorships.ts). The developer decided a request only asks to be the mentor's
// mentee, with a message and no topic; a mentee has one mentor, and a mentor may have many
// mentees. The Worker checks every limit; the app only says in advance what it would refuse.

export type MentorshipStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'ended';

/** One of the signed-in member's own requests, as a mentee. */
export interface MyRequest {
  id: string;
  mentorUid: string;
  status: MentorshipStatus;
  /** When the mentor declined, or null. */
  declinedAt: Date | null;
}

/** The longest message a request may carry (MAX_MENTORSHIP_MESSAGE in worker/src/model.ts). */
export const MAX_MESSAGE = 500;

/** Days after a decline before the same mentor may be asked again (FR-5.10). */
export const RESEND_AFTER_DECLINE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a member may do about one mentor in the directory. */
export type AskState =
  | { kind: 'mentor' }
  | { kind: 'requested' }
  | { kind: 'declined'; askAgainFrom: Date }
  | { kind: 'busy' }
  | { kind: 'open' };

/**
 * Whether the member may ask this mentor, from their own requests (FR-5.10): not while they have
 * a mentor or a request waiting, and not within RESEND_AFTER_DECLINE_DAYS of this mentor
 * declining. "busy" is a mentor the member may not ask because of another mentorship.
 */
export function askState(requests: readonly MyRequest[], mentorUid: string, now: number): AskState {
  const withMentor = requests.filter((request) => request.mentorUid === mentorUid);
  if (withMentor.some(({ status }) => status === 'accepted')) {
    return { kind: 'mentor' };
  }
  if (withMentor.some(({ status }) => status === 'pending')) {
    return { kind: 'requested' };
  }
  if (requests.some(({ status }) => status === 'accepted' || status === 'pending')) {
    return { kind: 'busy' };
  }
  const askAgainFrom = withMentor
    .filter(({ status, declinedAt }) => status === 'declined' && declinedAt)
    .map(({ declinedAt }) => declinedAt!.getTime() + RESEND_AFTER_DECLINE_DAYS * DAY_MS)
    .reduce((latest, time) => Math.max(latest, time), 0);
  return askAgainFrom > now
    ? { kind: 'declined', askAgainFrom: new Date(askAgainFrom) }
    : { kind: 'open' };
}

/** A Firestore Timestamp, as the app's reads give it. */
interface Timestamp {
  toDate(): Date;
}

@Injectable({ providedIn: 'root' })
export class Mentorships {
  private readonly accounts = inject(Accounts);
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** The signed-in member's own requests as a mentee, of every status. */
  async mine(): Promise<MyRequest[]> {
    const uid = (await this.accounts.currentUser())?.uid;
    if (!uid) {
      return [];
    }
    const [firestore, { collection, getDocs, query, where }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    // The rules let a member list only their own, so the query must ask for just those.
    const snapshot = await getDocs(
      query(collection(firestore, 'mentorships'), where('menteeUid', '==', uid)),
    );
    return snapshot.docs.map((request) => {
      const data = request.data();
      return {
        id: request.id,
        mentorUid: String(data['mentorUid']),
        status: data['status'] as MentorshipStatus,
        declinedAt: (data['declinedAt'] as Timestamp | undefined)?.toDate() ?? null,
      };
    });
  }

  /** Asks a member to be the signed-in member's mentor. The Worker may refuse (FR-5.10). */
  async request(mentorUid: string, message: string): Promise<MyRequest> {
    const { id } = await this.api.post<{ id: string }>('/v1/mentorships', { mentorUid, message });
    return { id, mentorUid, status: 'pending', declinedAt: null };
  }
}
