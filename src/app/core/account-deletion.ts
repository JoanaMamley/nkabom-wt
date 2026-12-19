import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import type { MemberStatus } from './profile';

// Deleting a member's account and data (FR-2.8, NKB-309), as the Worker does it
// (worker/src/account-deletion.ts): the member asks, and an admin carries it out within 30 days.

/** A request waiting for an admin, as GET /v1/deletion-requests lists it. */
export interface DeletionRequestSummary {
  uid: string;
  email: string | null;
  /** null for an account that never registered. */
  name: string | null;
  status: MemberStatus | null;
  requestedAt: Date;
}

/** What carrying out a request answers: whether the member was told by email. */
export interface Deleted {
  uid: string;
  deleted: true;
  emailed: boolean;
}

/** A Firestore Timestamp, as the app's reads give it. */
interface Timestamp {
  toDate(): Date;
}

@Injectable({ providedIn: 'root' })
export class AccountDeletion {
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** When the member asked for their account to be deleted, or null if they have not. */
  async requestedAt(uid: string): Promise<Date | null> {
    const [firestore, { doc, getDoc }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const snapshot = await getDoc(doc(firestore, 'deletionRequests', uid));
    return snapshot.exists() ? (snapshot.data()['requestedAt'] as Timestamp).toDate() : null;
  }

  /** The member asks for their account to be deleted, and gets when the request was made. */
  async request(): Promise<Date> {
    const { requestedAt } = await this.api.post<{ requestedAt: string }>(
      '/v1/account/deletion-request',
    );
    return new Date(requestedAt);
  }

  /** The member changes their mind. */
  async cancel(): Promise<void> {
    await this.api.delete('/v1/account/deletion-request');
  }

  /** The requests waiting for an admin, oldest first. */
  async list(): Promise<DeletionRequestSummary[]> {
    const { requests } = await this.api.get<{
      requests: (Omit<DeletionRequestSummary, 'requestedAt'> & { requestedAt: string })[];
    }>('/v1/deletion-requests');
    return requests.map((request) => ({ ...request, requestedAt: new Date(request.requestedAt) }));
  }

  /** An admin carries out a request, deleting the account for good. */
  complete(uid: string): Promise<Deleted> {
    return this.api.post(`/v1/deletion-requests/${uid}/complete`);
  }
}
