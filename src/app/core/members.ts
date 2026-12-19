import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { type MemberRecord, type MemberStatus, toMemberRecord } from './profile';

// Every member's record, for admins (FR-3.2 to FR-3.4, NKB-401). The rules let admins read the
// whole members collection (firestore.rules), so the app reads it in one go and searches,
// filters, sorts and pages in the browser: 1,000 members is 1,000 document reads each time the
// page opens, well within the free plan's 50,000 a day, and every search after that costs
// nothing. Changes go through the Worker (NKB-402).

/** A member's record with its user ID. */
export interface Member extends MemberRecord {
  uid: string;
}

/** Every status, in the order the status filter lists them. */
export const MEMBER_STATUSES: readonly MemberStatus[] = [
  'pending',
  'active',
  'rejected',
  'deactivated',
];

/** The columns the list sorts by. Name sorts by surname, then first names. */
export type MemberSortField =
  'name' | 'dateOfBirth' | 'courseOrOccupation' | 'graduationYear' | 'status' | 'createdAt';

/** 1 for ascending, -1 for descending, as PrimeNG's table gives it. */
export type SortOrder = 1 | -1;

/** What the list is narrowed to. Null for a filter not set. */
export interface MemberFilters {
  search: string;
  status: MemberStatus | null;
  graduationYear: number | null;
}

@Injectable({ providedIn: 'root' })
export class Members {
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** Every member, of any status, in no particular order. */
  async list(): Promise<Member[]> {
    const [firestore, { collection, getDocs }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const snapshot = await getDocs(collection(firestore, 'members'));
    // The document ID last, so no stored field can stand in for it.
    return snapshot.docs.map((member) => ({ ...toMemberRecord(member.data()), uid: member.id }));
  }

  /** A short-lived link for showing a member's photo, which admins may see (NKB-115). */
  async photoUrl(path: string): Promise<string> {
    const { url } = await this.api.post<{ url: string }>('/v1/photos/download-url', { path });
    return url;
  }
}

/**
 * Text for comparing names: lower case, without accents, with single spaces, as the Worker
 * compares them for duplicates (fullName in worker/src/registrations.ts).
 */
export function normalizeName(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * A name for searching: as normalizeName, and also with hyphens as spaces and without
 * apostrophes, so "mensah bonsu" finds Mensah-Bonsu and "obrien" finds O'Brien.
 */
function searchable(text: string): string {
  return normalizeName(text.replace(/['’]/g, '').replace(/[-‐–]/g, ' '));
}

/**
 * Whether the member's name has the search text in it, ignoring case, accents, hyphens,
 * apostrophes and extra spaces, in either order: "ama mens" and "mensah ama" both find Ama
 * Mensah. An empty search finds everyone.
 */
export function matchesName(member: Pick<Member, 'firstNames' | 'surname'>, search: string) {
  const text = searchable(search);
  if (!text) {
    return true;
  }
  const first = searchable(member.firstNames);
  const surname = searchable(member.surname);
  return `${first} ${surname}`.includes(text) || `${surname} ${first}`.includes(text);
}

/** The members the filters let through. */
export function filterMembers(members: readonly Member[], filters: MemberFilters): Member[] {
  return members.filter(
    (member) =>
      (filters.status === null || member.status === filters.status) &&
      (filters.graduationYear === null || member.graduationYear === filters.graduationYear) &&
      matchesName(member, filters.search),
  );
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

function byName(a: Member, b: Member): number {
  return collator.compare(a.surname, b.surname) || collator.compare(a.firstNames, b.firstNames);
}

const COMPARE: Record<MemberSortField, (a: Member, b: Member) => number> = {
  name: byName,
  // YYYY-MM-DD sorts as text.
  dateOfBirth: (a, b) => a.dateOfBirth.localeCompare(b.dateOfBirth),
  courseOrOccupation: (a, b) => collator.compare(a.courseOrOccupation, b.courseOrOccupation),
  graduationYear: (a, b) => a.graduationYear - b.graduationYear,
  status: (a, b) => MEMBER_STATUSES.indexOf(a.status) - MEMBER_STATUSES.indexOf(b.status),
  createdAt: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
};

/** A sorted copy, members alike in that column by name, so the order never jumps about. */
export function sortMembers(
  members: readonly Member[],
  field: MemberSortField,
  order: SortOrder,
): Member[] {
  const compare = COMPARE[field];
  return [...members].sort((a, b) => order * compare(a, b) || byName(a, b));
}

/** The graduation years the members have, latest first, for the filter. */
export function graduationYears(members: readonly Member[]): number[] {
  return [...new Set(members.map(({ graduationYear }) => graduationYear))].sort((a, b) => b - a);
}
