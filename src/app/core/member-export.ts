import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import { isoDate } from './dates';
import { type Member, type MemberFilters, STATUS_LABELS } from './members';
import { RecentSignIn } from './recent-sign-in';
import { type Cell, CSV_TYPE, toCsv, toXlsx, XLSX_TYPE } from './spreadsheet';

// Admins export the members list as the Members page shows it, searched, filtered and sorted, to
// CSV or Excel (FR-3.6, NKB-404). The page already holds the members, so the file is made here.
// The Worker first records the export in the audit log and gives the members' email addresses,
// which the list does not hold, from Firebase Auth, which costs no Firestore reads
// (worker/src/member-export.ts). It wants a recent sign-in, as the file holds every member's
// personal details, so the call goes through RecentSignIn, which asks the admin to confirm.

export type ExportFormat = 'csv' | 'xlsx';

/** The most members one export may hold, as the Worker allows (MAX_EXPORT_MEMBERS there). */
export const MAX_EXPORT_MEMBERS = 2000;

/** What the page says when the list holds more than that. */
export const TOO_MANY_TO_EXPORT = `Export at most ${MAX_EXPORT_MEMBERS.toLocaleString('en')} members at a time: narrow the list with the filters.`;

/** What POST /v1/members/export answers: each member's email, if their account has one. */
interface ExportAnswer {
  emails: Record<string, string>;
}

/** The file's columns, with the width of each in Excel. */
const COLUMNS: readonly {
  header: string;
  width: number;
  value: (member: Member, email: string | null) => Cell;
}[] = [
  { header: 'First names', width: 20, value: (member) => member.firstNames },
  { header: 'Surname', width: 18, value: (member) => member.surname },
  { header: 'Email', width: 30, value: (_, email) => email },
  { header: 'Date of birth', width: 13, value: (member) => localDay(member.dateOfBirth) },
  {
    header: 'Student or working',
    width: 20,
    value: (member) => (member.stage === 'student' ? 'Student' : 'Graduate or working'),
  },
  { header: 'Course or occupation', width: 28, value: (member) => member.courseOrOccupation },
  { header: 'Graduation year', width: 15, value: (member) => member.graduationYear },
  { header: 'Status', width: 12, value: (member) => STATUS_LABELS[member.status] },
  { header: 'Registered', width: 12, value: (member) => member.createdAt },
  // FR-6.10: the version the member last accepted (NKB-703).
  {
    header: 'Constitution accepted',
    width: 14,
    value: (member) => member.constitutionVersion ?? null,
  },
];

/** The file's rows: the header, then one per member in the order given. */
export function exportRows(
  members: readonly Member[],
  emails: Readonly<Record<string, string>>,
): Cell[][] {
  return [
    COLUMNS.map(({ header }) => header),
    ...members.map((member) =>
      COLUMNS.map(({ value }) =>
        value(member, Object.hasOwn(emails, member.uid) ? emails[member.uid] : null),
      ),
    ),
  ];
}

/** The file's name, with today's date: nkabom-members-2026-12-19.xlsx. */
export function exportFileName(format: ExportFormat, today = new Date()): string {
  return `nkabom-members-${isoDate(today)}.${format}`;
}

@Injectable({ providedIn: 'root' })
export class MemberExport {
  private readonly api = inject(Api);
  private readonly recentSignIn = inject(RecentSignIn);

  /**
   * Records the export, then saves the file to the device. Gives the file's name. Fails, with
   * nothing saved, if the Worker refuses or cannot record it, or the admin does not confirm.
   */
  async download(
    members: readonly Member[],
    format: ExportFormat,
    filters: MemberFilters,
  ): Promise<string> {
    const { emails } = await this.recentSignIn.run(() =>
      this.api.post<ExportAnswer>('/v1/members/export', {
        format,
        uids: members.map(({ uid }) => uid),
        filters: {
          status: filters.status,
          graduationYear: filters.graduationYear,
          constitution: filters.constitution,
          // Whether the list was searched, never the text, which may be a member's name.
          searched: filters.search.trim() !== '',
        },
      }),
    );
    const rows = exportRows(members, emails);
    const blob =
      format === 'csv'
        ? new Blob([toCsv(rows)], { type: CSV_TYPE })
        : new Blob([toXlsx(rows, { name: 'Members', widths: COLUMNS.map(({ width }) => width) })], {
            type: XLSX_TYPE,
          });
    const name = exportFileName(format);
    save(blob, name);
    return name;
  }
}

/** Saves the file through the browser's download, as a link to it would. */
function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A YYYY-MM-DD date as that day on this device, so it is not moved by the time zone. */
function localDay(date: string): Date | string {
  const [year, month, day] = date.split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : date;
}
