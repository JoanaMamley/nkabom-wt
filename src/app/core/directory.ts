import { inject, Injectable } from '@angular/core';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { containsText, LIST_MAX_AGE_MS, matchesName } from './members';

// The mentor directory (FR-5.1 to FR-5.3, NKB-601): every approved member's limited profile, for
// approved members and admins. The Worker keeps every entry in one document, directoryIndex/all
// (worker/src/directory.ts), so the whole directory is one read, and searching, filtering and
// paging happen in the browser: the free plan's 50,000 reads a day would allow only about 50
// visits at 1,000 members if each entry were read on its own. The rules let only approved
// members and admins read it (firestore.rules). Like the Members list, it is kept for a few
// minutes (LIST_MAX_AGE_MS), so coming back to the page reads nothing.

/**
 * A member as the directory shows them: only the FR-5.2 fields (DirectoryEntry in
 * worker/src/model.ts), never date of birth or contact details, with their user ID.
 */
export interface Mentor {
  uid: string;
  firstNames: string;
  surname: string;
  photoPath: string;
  courseOrOccupation: string;
  graduationYear: number;
}

/** What the directory is narrowed to: name, course or occupation, and graduation year. */
export interface MentorFilters {
  search: string;
  field: string;
  graduationYear: number | null;
}

/** What POST /v1/directory/photo-urls answers: links keyed by user ID. */
interface PhotoLinks {
  urls: Record<string, string>;
}

/** The most photos the Worker gives links for in one call (MAX_PHOTO_LINKS in directory.ts). */
export const MAX_PHOTO_LINKS = 50;

interface Cached {
  owner: string;
  at: number;
  mentors: Mentor[];
}

@Injectable({ providedIn: 'root' })
export class Directory {
  private readonly accounts = inject(Accounts);
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  private cached: Cached | null = null;

  /**
   * Every member in the directory, in no particular order: as read in the last few minutes,
   * unless fresh is asked for. A list read for another sign-in is never given.
   */
  async list(fresh = false): Promise<Mentor[]> {
    const owner = (await this.accounts.currentUser())?.uid ?? '';
    const cached = this.cached;
    if (
      !fresh &&
      owner !== '' &&
      cached?.owner === owner &&
      Date.now() - cached.at < LIST_MAX_AGE_MS
    ) {
      return cached.mentors;
    }
    const mentors = await this.readIndex();
    this.cached = { owner, at: Date.now(), mentors };
    return mentors;
  }

  /**
   * Short-lived links for the given members' photos, keyed by user ID, in one call for up to
   * MAX_PHOTO_LINKS. A member no longer in the directory gets none.
   */
  async photoUrls(uids: readonly string[]): Promise<Record<string, string>> {
    const { urls } = await this.api.post<PhotoLinks>('/v1/directory/photo-urls', { uids });
    return urls;
  }

  /** The directory, from its one document. None yet before anyone is approved. */
  private async readIndex(): Promise<Mentor[]> {
    const [firestore, { doc, getDoc }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const index = await getDoc(doc(firestore, 'directoryIndex', 'all'));
    return index.exists() ? toMentors(index.data()) : [];
  }
}

/**
 * The directory's entries as mentors. Only the FR-5.2 fields are taken, so nothing else stored
 * with an entry could reach the page, and an entry missing one is left out. Fields starting with
 * an underscore, such as when the index was built (_builtAt), are not entries: user IDs are
 * letters and digits only.
 */
export function toMentors(index: Record<string, unknown>): Mentor[] {
  return Object.entries(index).flatMap(([uid, value]) => {
    if (uid.startsWith('_')) {
      return [];
    }
    const entry = (value ?? {}) as Record<string, unknown>;
    const { firstNames, surname, photoPath, courseOrOccupation, graduationYear } = entry;
    if (
      typeof firstNames !== 'string' ||
      typeof surname !== 'string' ||
      typeof courseOrOccupation !== 'string' ||
      typeof graduationYear !== 'number'
    ) {
      return [];
    }
    return [
      {
        uid,
        firstNames,
        surname,
        photoPath: typeof photoPath === 'string' ? photoPath : '',
        courseOrOccupation,
        graduationYear,
      },
    ];
  });
}

/** The mentors the search and filters let through (FR-5.3). */
export function filterMentors(mentors: readonly Mentor[], filters: MentorFilters): Mentor[] {
  return mentors.filter(
    (mentor) =>
      (filters.graduationYear === null || mentor.graduationYear === filters.graduationYear) &&
      containsText(mentor.courseOrOccupation, filters.field) &&
      matchesName(mentor, filters.search),
  );
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** A copy in name order: surname, then first names. */
export function sortMentors(mentors: readonly Mentor[]): Mentor[] {
  return [...mentors].sort(
    (a, b) =>
      collator.compare(a.surname, b.surname) || collator.compare(a.firstNames, b.firstNames),
  );
}
