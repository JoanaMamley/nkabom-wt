import { inject, Injectable } from '@angular/core';

import { FIRESTORE_LOADER } from './firebase';
import type { QueryConstraint, QueryDocumentSnapshot } from './firestore';
import { STATUS_LABELS } from './members';
import type { MemberStatus } from './profile';

// The audit log viewer (FR-8.3, NKB-406). The Worker adds an entry for each admin action
// (worker/src/audit.ts) and nothing edits or deletes one; admins read them here, straight from
// Firestore, newest first and a page at a time, filtered by admin, action and date. The filters
// run as Firestore queries, so a page costs its own reads however long the log grows, and the
// rules allow at most 100 entries a query (firestore.rules). The combined filters need the
// composite indexes in firestore.indexes.json.

/** Entries on a page, and how many more "Show more" adds. */
export const PAGE_SIZE = 50;

/** The actions the log records, as worker/src/model.ts lists them (AUDIT_ACTIONS). */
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

/** Each action as admins read it. */
export const ACTION_LABELS: Record<AuditAction, string> = {
  'admin.login': 'Logged in',
  'admin.googleSignIn': 'Logged in with Google for the first time',
  'admin.create': 'Added an admin',
  'admin.roleChange': "Changed an admin's role",
  'admin.deactivate': 'Deactivated an admin',
  'admin.reactivate': 'Reactivated an admin',
  'admin.delete': 'Deleted an admin',
  'account.devDelete': 'Deleted an account (testing)',
  'registration.approve': 'Approved a registration',
  'registration.reject': 'Rejected a registration',
  'member.edit': "Edited a member's details",
  'member.deactivate': 'Deactivated a member',
  'member.reactivate': 'Reactivated a member',
  'member.delete': "Deleted a member's account",
  'members.export': 'Exported members',
  'calendar.share': 'Shared the birthday calendar',
  'calendar.unshare': 'Stopped sharing the birthday calendar',
  'constitution.publish': 'Published a constitution version',
};

/** The label for any action, including one this version of the app does not know yet. */
export function actionLabel(action: string): string {
  return ACTION_LABELS[action as AuditAction] ?? action;
}

export interface AuditTarget {
  type: 'member' | 'admin' | 'constitution';
  id: string;
}

/** One entry, as the Worker wrote it (AuditEntry in worker/src/model.ts). */
export interface AuditEntry {
  id: string;
  actor: { uid: string; name: string | null; email: string | null };
  action: string;
  target: AuditTarget | null;
  details: Record<string, string | number | boolean | null> | null;
  /** Null only for an entry read before the server set its time. */
  at: Date | null;
}

/** What the log is narrowed to. Null for a filter not set; the days are whole days, inclusive. */
export interface AuditFilters {
  actor: string | null;
  action: AuditAction | null;
  from: Date | null;
  to: Date | null;
}

export const NO_FILTERS: AuditFilters = { actor: null, action: null, from: null, to: null };

/**
 * The times the days cover: from the start of the first day, on this device, to the start of the
 * day after the last, so the last day is included whole. A range picked backwards is put right.
 */
export function dayBounds(
  from: Date | null,
  to: Date | null,
): { start: Date | null; end: Date | null } {
  const [first, last] = from && to && from > to ? [to, from] : [from, to];
  const start = first ? new Date(first.getFullYear(), first.getMonth(), first.getDate()) : null;
  const end = last ? new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) : null;
  return { start, end };
}

/** Where a page ended, to start the next one after; only the AuditLog service reads it. */
export type AuditCursor = unknown;

export interface AuditPage {
  entries: AuditEntry[];
  /** Set when there are more entries after these. */
  next: AuditCursor | null;
}

/** An admin to filter by: one of the admin accounts, or one deleted since (from the log). */
export interface AuditActor {
  uid: string;
  label: string;
  deleted: boolean;
}

/** The member fields an edit names (member.edit's details), as the record page labels them. */
const FIELD_LABELS: Record<string, string> = {
  firstNames: 'first names',
  surname: 'surname',
  dateOfBirth: 'date of birth',
  stage: 'student or working',
  courseOrOccupation: 'course or occupation',
  graduationYear: 'graduation year',
};

/** How an admin logged in (admin.login's details), as Firebase names the sign-in method. */
const METHOD_LABELS: Record<string, string> = {
  password: 'With email and password',
  'google.com': 'With Google',
};

/** An export's constitution filter (FR-6.10, NKB-703), as the filters line names it. */
const CONSTITUTION_FILTERS: Record<string, string> = {
  accepted: 'accepted the current constitution',
  toAccept: 'still to accept the current constitution',
};

const ROLE_LABELS: Record<string, string> = {
  member: 'Member',
  admin: 'Admin',
  primaryAdmin: 'Primary Admin',
};

/**
 * An entry's details as lines to read: how an admin logged in, the reason for a rejection, the
 * fields an edit changed, the roles of a role change, or an export's file type, size and filters. The details never
 * hold a member's name or personal data (worker/src/model.ts). Details already shown as the
 * entry's subject (an admin's email, a constitution version) are left out; any other is shown
 * as it is.
 */
export function detailLines(entry: AuditEntry): string[] {
  const details = entry.details ?? {};
  const lines: string[] = [];
  const shown = new Set(['email', 'version']);
  const text = (key: string) => {
    shown.add(key);
    const value = details[key];
    return value === null || value === undefined ? null : String(value);
  };

  const method = text('method');
  if (method) {
    lines.push(METHOD_LABELS[method] ?? `With ${method}`);
  }
  const reason = text('reason');
  if (reason) {
    lines.push(`Reason: ${reason}`);
  }
  const fields = text('fields');
  if (fields) {
    const names = fields.split(',').map((field) => FIELD_LABELS[field.trim()] ?? field.trim());
    lines.push(`Changed: ${names.join(', ')}`);
  }
  const from = text('from');
  const to = text('to');
  if (from || to) {
    lines.push(`From ${ROLE_LABELS[from ?? ''] ?? from} to ${ROLE_LABELS[to ?? ''] ?? to}`);
  }
  if (entry.action === 'members.export') {
    const format = text('format');
    const members = Number(text('members'));
    lines.push(
      `${format === 'xlsx' ? 'Excel' : 'CSV'} file of ${members} ${members === 1 ? 'member' : 'members'}`,
    );
    const filters = [
      text('status') && `status ${STATUS_LABELS[text('status') as MemberStatus] ?? text('status')}`,
      text('graduationYear') && `graduation year ${text('graduationYear')}`,
      text('constitution') &&
        (CONSTITUTION_FILTERS[text('constitution')!] ?? `constitution ${text('constitution')}`),
      details['searched'] === true && 'a name search',
    ].filter(Boolean);
    shown.add('searched');
    lines.push(filters.length ? `Filtered by ${filters.join(', ')}` : 'The whole list');
  }
  for (const [key, value] of Object.entries(details)) {
    if (!shown.has(key) && value !== null) {
      lines.push(`${key}: ${value}`);
    }
  }
  return lines;
}

/** A Firestore Timestamp, as the app's reads give it. */
interface Timestamp {
  toDate(): Date;
}

/** An entry from its Firestore document, coping with any field missing. */
export function toAuditEntry(id: string, data: Record<string, unknown>): AuditEntry {
  const actor = (data['actor'] ?? {}) as Record<string, unknown>;
  const target = data['target'] as Record<string, unknown> | null | undefined;
  const at = data['at'] as Timestamp | null | undefined;
  const string = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    id,
    actor: {
      uid: string(actor['uid']) ?? '',
      name: string(actor['name']),
      email: string(actor['email']),
    },
    action: string(data['action']) ?? '',
    target:
      target && typeof target['id'] === 'string'
        ? { type: target['type'] as AuditTarget['type'], id: target['id'] }
        : null,
    details: (data['details'] as AuditEntry['details']) ?? null,
    at: at?.toDate() ?? null,
  };
}

/** Firestore's limit on the values of one "in" query. */
const IN_LIMIT = 30;

@Injectable({ providedIn: 'root' })
export class AuditLog {
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** A page of entries, newest first, after the given cursor (the first page without one). */
  async page(filters: AuditFilters, after: AuditCursor | null = null): Promise<AuditPage> {
    const [firestore, fs] = await Promise.all([this.loadFirestore(), import('./firestore')]);
    const { start, end } = dayBounds(filters.from, filters.to);
    const constraints: QueryConstraint[] = [];
    if (filters.actor) {
      constraints.push(fs.where('actor.uid', '==', filters.actor));
    }
    if (filters.action) {
      constraints.push(fs.where('action', '==', filters.action));
    }
    if (start) {
      constraints.push(fs.where('at', '>=', fs.Timestamp.fromDate(start)));
    }
    if (end) {
      constraints.push(fs.where('at', '<', fs.Timestamp.fromDate(end)));
    }
    constraints.push(fs.orderBy('at', 'desc'));
    if (after) {
      constraints.push(fs.startAfter(after as QueryDocumentSnapshot));
    }
    // One more than a page, to know whether there are more.
    constraints.push(fs.limit(PAGE_SIZE + 1));
    const snapshot = await fs.getDocs(
      fs.query(fs.collection(firestore, 'auditLog'), ...constraints),
    );
    const docs = snapshot.docs.slice(0, PAGE_SIZE);
    return {
      entries: docs.map((entry) => toAuditEntry(entry.id, entry.data())),
      next: snapshot.docs.length > PAGE_SIZE ? docs[docs.length - 1] : null,
    };
  }

  /**
   * The admins to filter by: every admin account, active or deactivated, and those deleted since,
   * whom only the log remembers (admin.delete, with their email). A few reads: one per admin.
   */
  async actors(): Promise<AuditActor[]> {
    const [firestore, fs] = await Promise.all([this.loadFirestore(), import('./firestore')]);
    const [admins, deletions] = await Promise.all([
      fs.getDocs(
        fs.query(
          fs.collection(firestore, 'users'),
          fs.where('role', 'in', ['admin', 'primaryAdmin']),
        ),
      ),
      fs.getDocs(
        fs.query(
          fs.collection(firestore, 'auditLog'),
          fs.where('action', '==', 'admin.delete'),
          fs.limit(100),
        ),
      ),
    ]);
    const actors = new Map<string, AuditActor>();
    for (const admin of admins.docs) {
      const data = admin.data();
      const label = [data['name'], data['email']].find((value) => typeof value === 'string');
      actors.set(admin.id, { uid: admin.id, label: label ?? 'An admin', deleted: false });
    }
    for (const deletion of deletions.docs) {
      const { target, details } = toAuditEntry(deletion.id, deletion.data());
      if (target && !actors.has(target.id)) {
        const email = typeof details?.['email'] === 'string' ? details['email'] : 'An admin';
        actors.set(target.id, { uid: target.id, label: email, deleted: true });
      }
    }
    return [...actors.values()].sort((a, b) =>
      a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }),
    );
  }

  /**
   * The names of these members, by user ID, for the entries' subjects: the log names members by
   * user ID only. One read per member found, 30 to a query; a deleted member is not found.
   */
  async memberNames(uids: readonly string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const unique = [...new Set(uids)];
    if (unique.length === 0) {
      return names;
    }
    const [firestore, fs] = await Promise.all([this.loadFirestore(), import('./firestore')]);
    const chunks: string[][] = [];
    for (let i = 0; i < unique.length; i += IN_LIMIT) {
      chunks.push(unique.slice(i, i + IN_LIMIT));
    }
    const snapshots = await Promise.all(
      chunks.map((chunk) =>
        fs.getDocs(
          fs.query(fs.collection(firestore, 'members'), fs.where(fs.documentId(), 'in', chunk)),
        ),
      ),
    );
    for (const snapshot of snapshots) {
      for (const member of snapshot.docs) {
        const { firstNames, surname } = member.data();
        names.set(member.id, `${firstNames ?? ''} ${surname ?? ''}`.trim());
      }
    }
    return names;
  }
}
