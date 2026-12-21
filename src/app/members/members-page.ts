import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  effect,
  inject,
  OnInit,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { MenuItem } from 'primeng/api';
import { InputText } from 'primeng/inputtext';
import { Menu } from 'primeng/menu';
import { Select } from 'primeng/select';
import { type TableLazyLoadEvent, TableModule } from 'primeng/table';
import { Tag } from 'primeng/tag';

import { ApiError } from '../core/api';
import { Constitution, type ConstitutionVersionSummary } from '../core/constitution';
import {
  type ExportFormat,
  MAX_EXPORT_MEMBERS,
  MemberExport,
  TOO_MANY_TO_EXPORT,
} from '../core/member-export';
import {
  CONSTITUTION_FILTER_LABELS,
  type ConstitutionFilter,
  filterMembers,
  graduationYears,
  type Member,
  type MemberSortField,
  MemberListView,
  Members,
  MEMBER_STATUSES,
  sortMembers,
  STATUS_LABELS,
  STATUS_SEVERITIES,
  toAccept,
} from '../core/members';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import type { MemberStatus } from '../core/profile';
import { NOT_CONFIRMED } from '../core/recent-sign-in';

type State = 'loading' | 'ready' | 'denied' | 'error';

const SORT_FIELDS: readonly MemberSortField[] = [
  'name',
  'dateOfBirth',
  'courseOrOccupation',
  'graduationYear',
  'status',
  'createdAt',
];

/** The choices of rows a page shows. */
const ROWS_PER_PAGE = [10, 25, 50, 100];

/**
 * Photo links last 10 minutes (worker/src/photos.ts). A photo already on the screen stays shown
 * once loaded; one shown later gets a new link if its link is older than this.
 */
const PHOTO_LINK_MS = 8 * 60 * 1000;

interface PhotoLink {
  url: string;
  at: number;
}

/**
 * Every member's record (FR-3.2 to FR-3.4, NKB-401): photo, name, date of birth, course or
 * occupation, graduation year, status and registration date, newest registration first. Admins
 * search by name and filter by status and graduation year, sort by any column and page through
 * the list. The records are read once from Firestore (Members) and everything else happens in the
 * browser, so it stays quick with 1,000 members; photos are fetched only for the rows on screen.
 * Export saves the members the search and filters let through, in the list's order, to CSV or
 * Excel (FR-3.6, NKB-404). Admins see which constitution version each member accepted, marked
 * when it is not the current one, and filter by who has accepted the current version (FR-6.10,
 * NKB-703), for one more read: the current version.
 */
@Component({
  selector: 'app-members-page',
  imports: [DatePipe, FormsModule, InputText, Menu, RouterLink, Select, TableModule, Tag],
  templateUrl: './members-page.html',
  styleUrl: './members-page.scss',
})
export class MembersPage implements OnInit {
  private readonly members = inject(Members);
  private readonly constitution = inject(Constitution);
  private readonly memberExport = inject(MemberExport);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly rowsPerPage = ROWS_PER_PAGE;
  protected readonly statusOptions = MEMBER_STATUSES.map((value) => ({
    label: STATUS_LABELS[value],
    value,
  }));

  protected readonly constitutionOptions = (['accepted', 'toAccept'] as const).map((value) => ({
    label: CONSTITUTION_FILTER_LABELS[value],
    value,
  }));
  /**
   * The current constitution version, for who has accepted it; null before the first is
   * published, or if it could not be read, when the list shows without the filter.
   */
  protected readonly currentConstitution = signal<ConstitutionVersionSummary | null>(null);

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  protected readonly all = signal<Member[]>([]);
  protected readonly refreshing = signal(false);
  protected readonly refreshError = signal(false);
  protected readonly exporting = signal(false);
  protected readonly exportDone = signal<string | null>(null);
  protected readonly exportError = signal<string | null>(null);

  /** The Export menu's choices. */
  protected readonly exportItems: MenuItem[] = [
    { label: 'CSV (.csv)', icon: 'pi pi-file', command: () => void this.export('csv') },
    { label: 'Excel (.xlsx)', icon: 'pi pi-file-excel', command: () => void this.export('xlsx') },
  ];

  /**
   * The search, filters, order and page, kept by Members so that coming back from a member's
   * record (NKB-402) finds the list as the admin left it. Read through the getters below, which
   * track the view itself as well, so everything follows once the kept one is in place.
   */
  private readonly view = signal(new MemberListView());
  protected get search() {
    return this.view().search;
  }
  protected get status() {
    return this.view().status;
  }
  protected get graduationYear() {
    return this.view().graduationYear;
  }
  protected get constitutionFilter() {
    return this.view().constitution;
  }
  protected get sortField() {
    return this.view().sortField;
  }
  protected get sortOrder() {
    return this.view().sortOrder;
  }
  protected get first() {
    return this.view().first;
  }
  protected get rows() {
    return this.view().rows;
  }

  protected readonly yearOptions = computed(() => graduationYears(this.all()));

  /** The members the search and filters let through, in the chosen order. */
  protected readonly shown = computed(() =>
    sortMembers(
      filterMembers(
        this.all(),
        {
          search: this.search(),
          status: this.status(),
          graduationYear: this.graduationYear(),
          constitution: this.constitutionFilter(),
        },
        this.currentConstitution()?.id ?? null,
      ),
      this.sortField(),
      this.sortOrder(),
    ),
  );

  /** The rows on the current page. */
  protected readonly page = computed(() =>
    this.shown().slice(this.first(), this.first() + this.rows()),
  );

  protected readonly filtered = computed(
    () =>
      this.search().trim() !== '' ||
      this.status() !== null ||
      this.graduationYear() !== null ||
      (this.constitutionFilter() !== null && this.currentConstitution() !== null),
  );

  private readonly photos = signal<ReadonlyMap<string, PhotoLink>>(new Map());
  private readonly fetching = new Set<string>();

  constructor() {
    // Fetch links for the photos on the page whenever it changes.
    effect(() => {
      const paths = this.page().map(({ photoPath }) => photoPath);
      untracked(() => this.fetchPhotos(paths));
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  /** Tracked, so the app is not stable (as tests wait for) until the list has loaded. */
  protected async load(): Promise<void> {
    const done = this.pendingTasks.add();
    try {
      await this.read();
    } finally {
      done();
    }
  }

  /** Reads the list again now, for changes since it was read, such as new registrations. */
  protected async refresh(): Promise<void> {
    const done = this.pendingTasks.add();
    this.refreshing.set(true);
    this.refreshError.set(false);
    try {
      this.all.set(await this.members.list(true));
    } catch {
      // The list already on show stays.
      this.refreshError.set(true);
    } finally {
      this.refreshing.set(false);
      done();
    }
  }

  private async read(): Promise<void> {
    this.state.set('loading');
    try {
      this.view.set(await this.members.view());
      const [all, index] = await Promise.all([
        this.members.list(),
        // Without it the list still shows, only without who has accepted the current version.
        this.constitution.loadIndex().catch(() => null),
      ]);
      this.all.set(all);
      this.currentConstitution.set(index?.current ?? null);
      this.state.set('ready');
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      // The rules refuse a member, or an admin whose sign-in has ended (firestore.rules).
      if (code === 'permission-denied') {
        this.state.set('denied');
        return;
      }
      // Firestore could not reach its servers, as when the connection is down.
      this.loadError.set(code === 'unavailable' ? UNREACHABLE : SOMETHING_WENT_WRONG);
      this.state.set('error');
    }
  }

  /**
   * Saves the members on show, all pages of them, to a file. The Worker records the export in the
   * audit log first, and may ask the admin to confirm it is them.
   */
  protected async export(format: ExportFormat): Promise<void> {
    const members = this.shown();
    if (this.exporting() || members.length === 0) {
      return;
    }
    this.exportDone.set(null);
    this.exportError.set(null);
    // Said before anything is asked of the admin, as the Worker would refuse it.
    if (members.length > MAX_EXPORT_MEMBERS) {
      this.exportError.set(TOO_MANY_TO_EXPORT);
      return;
    }
    const done = this.pendingTasks.add();
    this.exporting.set(true);
    try {
      const file = await this.memberExport.download(members, format, {
        search: this.search(),
        status: this.status(),
        graduationYear: this.graduationYear(),
        // Only as applied: without the current version it lets everyone through.
        constitution: this.currentConstitution() ? this.constitutionFilter() : null,
      });
      this.exportDone.set(
        `${members.length} ${members.length === 1 ? 'member' : 'members'} saved to ${file}.`,
      );
    } catch (error) {
      this.exportError.set(
        error instanceof ApiError
          ? error.message === NOT_CONFIRMED
            ? 'Nothing was exported, as you did not confirm it was you.'
            : error.message
          : SOMETHING_WENT_WRONG,
      );
    } finally {
      this.exporting.set(false);
      done();
    }
  }

  protected name(member: Member): string {
    return `${member.firstNames} ${member.surname}`;
  }

  protected statusLabel(member: Member): string {
    return STATUS_LABELS[member.status];
  }

  protected statusSeverity(member: Member): (typeof STATUS_SEVERITIES)[MemberStatus] {
    return STATUS_SEVERITIES[member.status];
  }

  /** Whether the member has yet to accept the current constitution version (FR-6.10). */
  protected toAccept(member: Member): boolean {
    return toAccept(member, this.currentConstitution()?.id ?? null);
  }

  protected photoUrl(member: Member): string | null {
    return this.photos().get(member.photoPath)?.url ?? null;
  }

  // Each change to the search or a filter goes back to the first page.
  protected setSearch(value: string): void {
    this.search.set(value);
    this.first.set(0);
  }

  protected setStatus(value: MemberStatus | null): void {
    this.status.set(value ?? null);
    this.first.set(0);
  }

  protected setGraduationYear(value: number | null): void {
    this.graduationYear.set(value ?? null);
    this.first.set(0);
  }

  protected setConstitutionFilter(value: ConstitutionFilter | null): void {
    this.constitutionFilter.set(value ?? null);
    this.first.set(0);
  }

  protected clearFilters(): void {
    this.search.set('');
    this.status.set(null);
    this.graduationYear.set(null);
    this.constitutionFilter.set(null);
    this.first.set(0);
  }

  /** PrimeNG's table asks for a page or an order (lazy mode); the list is already in memory. */
  protected onLazyLoad(event: TableLazyLoadEvent): void {
    const field = event.sortField as MemberSortField | undefined;
    if (field && SORT_FIELDS.includes(field)) {
      this.sortField.set(field);
    }
    if (event.sortOrder === 1 || event.sortOrder === -1) {
      this.sortOrder.set(event.sortOrder);
    }
    if (typeof event.rows === 'number' && event.rows > 0) {
      this.rows.set(event.rows);
    }
    this.first.set(event.first ?? 0);
  }

  private fetchPhotos(paths: string[]): void {
    const now = Date.now();
    for (const path of paths) {
      const link = this.photos().get(path);
      // A record without a photo has nothing to fetch.
      if (!path || this.fetching.has(path) || (link && now - link.at < PHOTO_LINK_MS)) {
        continue;
      }
      this.fetching.add(path);
      // Each on its own, so one that fails leaves the rest.
      void this.members
        .photoUrl(path)
        .then((url) =>
          this.photos.update((photos) => new Map(photos).set(path, { url, at: Date.now() })),
        )
        .catch(() => undefined)
        .finally(() => this.fetching.delete(path));
    }
  }
}
