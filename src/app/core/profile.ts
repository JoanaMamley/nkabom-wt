import { inject, Injectable } from '@angular/core';

import { Api, ApiError } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { UNREACHABLE } from './messages';
import { PhotoResizer } from './photo-resize';

// The rules for a member's details, as the Worker checks them (worker/src/model.ts and
// worker/src/members.ts). The app checks them first so members see each problem beside its field
// (FR-2.2), but the Worker decides.

/** FR-2.1 "Student or Graduate/Working", which the Worker calls the stage. */
export type Stage = 'student' | 'graduate';

/** The longest name, course or occupation the Worker accepts. */
export const MAX_TEXT_LENGTH = 100;

/** FR-2.2: graduation years from 1990 to 8 years from now. */
export const MIN_GRADUATION_YEAR = 1990;
export const MAX_YEARS_TO_GRADUATION = 8;

/** The earliest date of birth the Worker accepts, which rules out a mistyped century. */
export const EARLIEST_BIRTH_DATE = '1900-01-01';

/** FR-2.3: the photo types and size the Worker accepts (PHOTO_TYPES and MAX_PHOTO_BYTES). */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * The largest photo a member may choose. Bigger than the Worker's limit, as the photo is resized
 * to about 100 KB before it uploads (NKB-302) and many phones save photos over 5 MB. Not more, as
 * opening a much bigger photo can run a low-end phone out of memory (FR-8.1).
 */
export const MAX_CHOSEN_PHOTO_BYTES = 15 * 1024 * 1024;

/**
 * How long a photo upload may take. Longer than other calls (API_TIMEOUT_MS), as a 5 MB photo on
 * a slow phone connection takes a while (FR-8.1).
 */
export const PHOTO_UPLOAD_TIMEOUT_MS = 120_000;

/** What POST /v1/registration takes (MemberDetails in worker/src/members.ts). */
export interface MemberDetails {
  firstNames: string;
  surname: string;
  /** YYYY-MM-DD. */
  dateOfBirth: string;
  stage: Stage;
  courseOrOccupation: string;
  graduationYear: number;
  /** Where the photo was uploaded, from uploadPhoto. */
  photoPath: string;
}

/**
 * What POST /v1/registration takes: the details with the consent to the privacy notice (FR-2.7)
 * and the constitution version the member accepted (FR-6.8, NKB-303).
 */
export interface Registration extends MemberDetails {
  privacyConsent: true;
  constitutionVersionId: string;
}

/** The code the Worker refuses a registration with when a newer constitution has been published. */
export const CONSTITUTION_CHANGED = 'constitution-changed';

/** The member's own profile as Firestore holds it (MemberProfile in worker/src/model.ts). */
export interface MemberRecord extends MemberDetails {
  status: 'pending' | 'active' | 'rejected' | 'deactivated';
}

/** What POST /v1/photos/upload-url answers. */
interface UploadLink {
  url: string;
  path: string;
}

/**
 * The logged-in member's own profile (FR-2.1). The app reads it from Firestore, where the rules
 * let each member read only their own, and changes it only through the Worker.
 */
@Injectable({ providedIn: 'root' })
export class MyProfile {
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);
  private readonly resizer = inject(PhotoResizer);

  /** The member's profile, or null if they have not registered yet. */
  async load(uid: string): Promise<MemberRecord | null> {
    const [firestore, { doc, getDoc }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const snapshot = await getDoc(doc(firestore, 'members', uid));
    return snapshot.exists() ? (snapshot.data() as MemberRecord) : null;
  }

  /** Sends the registration form, which makes the member pending (FR-2.9). */
  async register(registration: Registration): Promise<void> {
    await this.api.post('/v1/registration', registration);
  }

  /**
   * Resizes a photo in the browser (NKB-302), uploads it through a link the Worker signs (NKB-115)
   * and gives the path to save in the profile. Throws UnreadablePhotoError if the photo cannot be
   * opened, and an ApiError with the Worker's reason if it refuses the photo.
   */
  async uploadPhoto(original: File): Promise<string> {
    const file = await this.resizer.resize(original);
    const { url, path } = await this.api.post<UploadLink>('/v1/photos/upload-url', {
      contentType: file.type,
      size: file.size,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PHOTO_UPLOAD_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
        signal: controller.signal,
      });
    } catch {
      throw new ApiError(0, UNREACHABLE);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(response.status, data.error ?? 'Your photo could not be uploaded.');
    }
    return path;
  }
}
