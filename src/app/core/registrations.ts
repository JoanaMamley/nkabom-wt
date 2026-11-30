import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import type { MemberStatus, Stage } from './profile';

// Pending registrations (FR-2.6, FR-2.9, NKB-305, NKB-307), as the Worker lists them
// (worker/src/registrations.ts). Admins list and decide them only through the Worker.

/** FR-2.9: the longest reason the Worker takes for a rejection. */
export const MAX_REJECTION_REASON_LENGTH = 500;

/** Another profile with the same name and date of birth (FR-2.6). */
export interface PossibleDuplicate {
  uid: string;
  firstNames: string;
  surname: string;
  status: MemberStatus;
  createdAt: Date;
}

export interface PendingRegistration {
  uid: string;
  email: string | null;
  firstNames: string;
  surname: string;
  /** YYYY-MM-DD. */
  dateOfBirth: string;
  stage: Stage;
  courseOrOccupation: string;
  graduationYear: number;
  photoPath: string;
  createdAt: Date;
  duplicates: PossibleDuplicate[];
}

/** What approving or rejecting answers: whether the member was emailed the decision. */
export interface Decision {
  uid: string;
  status: 'active' | 'rejected';
  emailed: boolean;
}

/** The JSON form, with its times as strings. */
type Listed = Omit<PendingRegistration, 'createdAt' | 'duplicates'> & {
  createdAt: string;
  duplicates: (Omit<PossibleDuplicate, 'createdAt'> & { createdAt: string })[];
};

@Injectable({ providedIn: 'root' })
export class Registrations {
  private readonly api = inject(Api);

  /** The pending registrations, oldest first. */
  async list(): Promise<PendingRegistration[]> {
    const { registrations } = await this.api.get<{ registrations: Listed[] }>('/v1/registrations');
    return registrations.map((registration) => ({
      ...registration,
      createdAt: new Date(registration.createdAt),
      duplicates: registration.duplicates.map((duplicate) => ({
        ...duplicate,
        createdAt: new Date(duplicate.createdAt),
      })),
    }));
  }

  approve(uid: string): Promise<Decision> {
    return this.api.post(`/v1/registrations/${uid}/approve`);
  }

  /** An empty reason gives none. */
  reject(uid: string, reason: string): Promise<Decision> {
    const trimmed = reason.trim();
    return this.api.post(`/v1/registrations/${uid}/reject`, trimmed ? { reason: trimmed } : {});
  }

  /** A short-lived link for showing a registration's photo, which admins may see (NKB-115). */
  async photoUrl(path: string): Promise<string> {
    const { url } = await this.api.post<{ url: string }>('/v1/photos/download-url', { path });
    return url;
  }
}
