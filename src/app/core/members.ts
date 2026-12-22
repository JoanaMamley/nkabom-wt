import { inject, Injectable, signal } from '@angular/core';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import {
  type MemberDetails,
  type MemberRecord,
  type MemberStatus,
  toMemberRecord,
} from './profile';

// Every member's record, for admins (FR-3.2 to FR-3.4, NKB-401). The rules let admins read the
// whole members collection (firestore.rules), so the app reads it in one go and searches,
// filters, sorts and pages in the browser: 1,000 members is 1,000 document reads, and every
// search after that costs nothing. The list is kept for a few minutes (LIST_MAX_AGE_MS), so an
// admin going from the list to a member's record and back (NKB-402) does not read it all again:
// at 1,000 reads a time, the free plan's 50,000 a day would otherwise go fast. Changes go through
// the Worker (worker/src/member-records.ts, NKB-402).

/** How long the list is kept before it is read again; the page's Refresh reads it at once. */
export const LIST_MAX_AGE_MS = 5 * 60 * 1000;

/** A member's record with its user ID. */
export interface Member extends MemberRecord {
  uid: string;
}

/**
 * A member's full record (FR-3.5, NKB-402): their profile with the account's email, and when
 * each step happened. A time is null when that step has not happened, and the constitution null
 * for a member who has not accepted one.
 */
export interface MemberDetail extends Member {
  email: string | null;
  privacyConsentAt: Date | null;
  constitutionVersion: string | null;
  constitutionAcceptedAt: Date | null;
  approvedAt: Date | null;
  rejectedAt: Date | null;
  deactivatedAt: Date | null;
  reactivatedAt: Date | null;
}

/** What PATCH /v1/members/{uid} answers: the fields that differed and were saved. */
export interface MemberEdit {
  uid: string;
  changed: string[];
}

/** A Firestore Timestamp, as the app's reads give it. */
interface Timestamp {
  toDate(): Date;
}

/** Every status, in the order the status filter lists them. */
export const MEMBER_STATUSES: readonly MemberStatus[] = [
  'pending',
  'active',
  'rejected',
  'deactivated',
];

/** Each status as admins see it, on the list and the record. */
export const STATUS_LABELS: Record<MemberStatus, string> = {
  pending: 'Pending',
  active: 'Active',
  rejected: 'Rejected',
  deactivated: 'Deactivated',
};

/** The colour of each status's PrimeNG tag. */
export const STATUS_SEVERITIES: Record<MemberStatus, 'warn' | 'success' | 'danger' | 'secondary'> =
  {
    pending: 'warn',
    active: 'success',
    rejected: 'danger',
    deactivated: 'secondary',
  };

/** The columns the list sorts by. Name sorts by surname, then first names. */
export type MemberSortField =
  'name' | 'dateOfBirth' | 'courseOrOccupation' | 'graduationYear' | 'status' | 'createdAt';

/** 1 for ascending, -1 for descending, as PrimeNG's table gives it. */
export type SortOrder = 1 | -1;

/**
 * Who has accepted the current constitution version (FR-6.10, NKB-703): those who have, and the
 * pending and approved members still to, whom the site holds to it (core/constitution-gate.ts).
 */
export type ConstitutionFilter = 'accepted' | 'toAccept';

export const CONSTITUTION_FILTER_LABELS: Record<ConstitutionFilter, string> = {
  accepted: 'Accepted the current version',
  toAccept: 'Still to accept it',
};

/** What the list is narrowed to. Null for a filter not set. */
export interface MemberFilters {
  search: string;
  status: MemberStatus | null;
  graduationYear: number | null;
  constitution: ConstitutionFilter | null;
}

/** The member statuses held to the current constitution version, as ConstitutionGate holds them. */
const BOUND_STATUSES: readonly MemberStatus[] = ['pending', 'active'];

/**
 * Whether the member has yet to accept the current constitution version, given by its ID (null
 * before the first is published, or if it could not be read): a pending or approved member only.
 */
export function toAccept(member: Member, currentVersionId: string | null): boolean {
  return (
    currentVersionId !== null &&
    BOUND_STATUSES.includes(member.status) &&
    member.constitutionVersionId !== currentVersionId
  );
}

/** Rows a page of the list shows at first. */
export const LIST_ROWS = 25;

/**
 * How the admin left the members list: the search, filters, order and page, so coming back from
 * a member's record finds it as it was. Kept for the signed-in admin only.
 */
export class MemberListView {
  readonly search = signal('');
  readonly status = signal<MemberStatus | null>(null);
  readonly graduationYear = signal<number | null>(null);
  readonly constitution = signal<ConstitutionFilter | null>(null);
  readonly sortField = signal<MemberSortField>('createdAt');
  readonly sortOrder = signal<SortOrder>(-1);
  readonly first = signal(0);
  readonly rows = signal(LIST_ROWS);
}

/** The list as last read, whose sign-in it was read for, and when. */
interface Cached {
  owner: string;
  at: number;
  members: Member[];
}

@Injectable({ providedIn: 'root' })
export class Members {
  private readonly accounts = inject(Accounts);
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  private cached: Cached | null = null;
  private viewOwner: string | null = null;
  private currentView = new MemberListView();

  /**
   * Every member, of any status, in no particular order: as read in the last few minutes, unless
   * fresh is asked for. A list read for another sign-in is never given, so nothing one admin
   * read stays for whoever signs in next on the device.
   */
  async list(fresh = false): Promise<Member[]> {
    const owner = (await this.accounts.currentUser())?.uid ?? '';
    const cached = this.cached;
    if (
      !fresh &&
      cached?.owner === owner &&
      owner !== '' &&
      Date.now() - cached.at < LIST_MAX_AGE_MS
    ) {
      return cached.members;
    }
    const members = await this.readAll();
    this.cached = { owner, at: Date.now(), members };
    return members;
  }

  /**
   * Drops the kept list, so the next one is read afresh: after a change made elsewhere, such as
   * approving a registration (NKB-307) or deleting an account (NKB-309).
   */
  forget(): void {
    this.cached = null;
  }

  /** How the signed-in admin left the list; a fresh one for anyone else. */
  async view(): Promise<MemberListView> {
    const owner = (await this.accounts.currentUser())?.uid ?? null;
    if (owner !== this.viewOwner) {
      this.viewOwner = owner;
      this.currentView = new MemberListView();
    }
    return this.currentView;
  }

  /**
   * One member's full record, or null if there is no such member (FR-3.5). The kept list takes
   * the record as read, so it shows any change made to it.
   */
  async get(uid: string): Promise<MemberDetail | null> {
    const detail = await this.readOne(uid);
    this.keep(uid, detail);
    return detail;
  }

  /** Every member, from Firestore. */
  private async readAll(): Promise<Member[]> {
    const [firestore, { collection, getDocs }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const snapshot = await getDocs(collection(firestore, 'members'));
    // The document ID last, so no stored field can stand in for it.
    return snapshot.docs.map((member) => ({ ...toMemberRecord(member.data()), uid: member.id }));
  }

  /** One member's full record, from Firestore. */
  private async readOne(uid: string): Promise<MemberDetail | null> {
    const [firestore, { doc, getDoc }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const [member, user] = await Promise.all([
      getDoc(doc(firestore, 'members', uid)),
      getDoc(doc(firestore, 'users', uid)),
    ]);
    if (!member.exists()) {
      return null;
    }
    const data = member.data();
    const time = (field: string) => (data[field] as Timestamp | undefined)?.toDate() ?? null;
    const email = user.exists() ? user.data()['email'] : null;
    return {
      ...toMemberRecord(data),
      uid,
      email: typeof email === 'string' ? email : null,
      privacyConsentAt: time('privacyConsentAt'),
      constitutionVersion:
        typeof data['constitutionVersion'] === 'string' ? data['constitutionVersion'] : null,
      constitutionAcceptedAt: time('constitutionAcceptedAt'),
      approvedAt: time('approvedAt'),
      rejectedAt: time('rejectedAt'),
      deactivatedAt: time('deactivatedAt'),
      reactivatedAt: time('reactivatedAt'),
    };
  }

  /**
   * Puts a member as just read into the kept list, or takes them out if they are gone, so the
   * list shows each change an admin makes without reading it all again.
   */
  private keep(uid: string, member: Member | null): void {
    const cached = this.cached;
    if (!cached) {
      return;
    }
    const others = cached.members.filter((kept) => kept.uid !== uid);
    this.cached = { ...cached, members: member ? [...others, member] : others };
  }

  /**
   * Changes a member's details, any but the photo (FR-3.8, NKB-402). The Worker saves those that
   * differ and records the change in the audit log.
   */
  edit(uid: string, changes: Partial<Omit<MemberDetails, 'photoPath'>>): Promise<MemberEdit> {
    return this.api.patch(`/v1/members/${uid}`, changes);
  }

  /** Deactivates an active member, which takes them out of the directory (FR-3.8). */
  async deactivate(uid: string): Promise<void> {
    await this.api.post(`/v1/members/${uid}/deactivate`);
  }

  /** Makes a deactivated member active again. */
  async reactivate(uid: string): Promise<void> {
    await this.api.post(`/v1/members/${uid}/reactivate`);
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

/**
 * Whether the text has the search in it, compared as names are: ignoring case, accents, hyphens,
 * apostrophes and extra spaces, so "nurs" finds Nursing. An empty search finds everything.
 */
export function containsText(text: string, search: string): boolean {
  return searchable(text).includes(searchable(search));
}

/** The members the filters let through. */
export function filterMembers(
  members: readonly Member[],
  filters: MemberFilters,
  currentVersionId: string | null = null,
): Member[] {
  return members.filter(
    (member) =>
      (filters.status === null || member.status === filters.status) &&
      (filters.graduationYear === null || member.graduationYear === filters.graduationYear) &&
      matchesConstitution(member, filters.constitution, currentVersionId) &&
      matchesName(member, filters.search),
  );
}

/** Without the current version, the constitution filter cannot be told, so it lets all through. */
function matchesConstitution(
  member: Member,
  filter: ConstitutionFilter | null,
  currentVersionId: string | null,
): boolean {
  if (filter === null || currentVersionId === null) {
    return true;
  }
  return filter === 'toAccept'
    ? toAccept(member, currentVersionId)
    : member.constitutionVersionId === currentVersionId;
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
export function graduationYears(members: readonly Pick<Member, 'graduationYear'>[]): number[] {
  return [...new Set(members.map(({ graduationYear }) => graduationYear))].sort((a, b) => b - a);
}

/** The dashboard's counts (FR-3.9, NKB-403), worked out from the list so they always match it. */
export interface MemberSummary {
  /** Approved members: those with status active. */
  members: number;
  students: number;
  graduates: number;
  /** Approved members per graduation year, latest year first. */
  perYear: { year: number; count: number }[];
  /** Every record by status, so the counts add up to the whole list. */
  byStatus: Record<MemberStatus, number>;
}

/**
 * The counts FR-3.9 asks for. The developer decided "members" means approved members, as only
 * they are in the directory and the community: pending, rejected and deactivated records are
 * counted by status instead.
 */
export function summarize(all: readonly Member[]): MemberSummary {
  const byStatus = Object.fromEntries(MEMBER_STATUSES.map((status) => [status, 0])) as Record<
    MemberStatus,
    number
  >;
  const years = new Map<number, number>();
  let students = 0;
  for (const member of all) {
    byStatus[member.status]++;
    if (member.status === 'active') {
      if (member.stage === 'student') {
        students++;
      }
      years.set(member.graduationYear, (years.get(member.graduationYear) ?? 0) + 1);
    }
  }
  return {
    members: byStatus.active,
    students,
    graduates: byStatus.active - students,
    perYear: [...years].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year),
    byStatus,
  };
}
