import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DatePicker } from 'primeng/datepicker';
import { Select } from 'primeng/select';
import { TableModule } from 'primeng/table';

import {
  ACTION_LABELS,
  actionLabel,
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditActor,
  type AuditCursor,
  type AuditEntry,
  type AuditFilters,
  AuditLog,
  detailLines,
} from '../core/audit-log';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';

type State = 'loading' | 'ready' | 'denied' | 'error';

/** What an entry acted on, with a link to it when there is one to open. */
interface Subject {
  text: string;
  link: string[] | null;
}

/**
 * The audit log (FR-8.3, NKB-406): every admin action, newest first, with who did it, when, and
 * to whom. Admins filter by admin, action and dates, each filter a Firestore query
 * (core/audit-log.ts), and read on with "Show more". Nothing here can change an entry: the rules
 * refuse every write to the log.
 */
@Component({
  selector: 'app-audit-log-page',
  imports: [DatePipe, DatePicker, FormsModule, NgTemplateOutlet, RouterLink, Select, TableModule],
  templateUrl: './audit-log-page.html',
  styleUrl: './audit-log-page.scss',
})
export class AuditLogPage implements OnInit {
  private readonly auditLog = inject(AuditLog);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly actionOptions = AUDIT_ACTIONS.map((value) => ({
    label: ACTION_LABELS[value],
    value,
  })).sort((a, b) => a.label.localeCompare(b.label));
  protected readonly today = new Date();

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  protected readonly entries = signal<AuditEntry[]>([]);
  protected readonly loadingMore = signal(false);
  protected readonly moreError = signal(false);
  private next: AuditCursor | null = null;
  protected readonly hasMore = signal(false);

  protected readonly actor = signal<string | null>(null);
  protected readonly action = signal<AuditAction | null>(null);
  /** The picked days: none, the first only while picking, or both. */
  protected readonly range = signal<(Date | null)[] | null>(null);

  protected readonly actors = signal<AuditActor[]>([]);
  protected readonly actorOptions = computed(() =>
    this.actors().map(({ uid, label, deleted }) => ({
      value: uid,
      label: deleted ? `${label} (deleted)` : label,
    })),
  );
  private readonly actorLabels = computed(
    () => new Map(this.actors().map(({ uid, label }) => [uid, label])),
  );
  private readonly memberNames = signal<ReadonlyMap<string, string>>(new Map());
  /** Members already looked up, found or not, so none is read twice. */
  private readonly lookedUp = new Set<string>();

  protected readonly filtered = computed(
    () => this.actor() !== null || this.action() !== null || this.range() !== null,
  );

  /** Each answer is for the latest request only, so a slow one never overwrites a newer one. */
  private request = 0;

  ngOnInit(): void {
    void this.load();
    void this.loadActors();
  }

  /** The first page for the filters as they are. Tracked, so tests wait for it. */
  protected async load(): Promise<void> {
    const request = ++this.request;
    const done = this.pendingTasks.add();
    this.state.set('loading');
    this.moreError.set(false);
    try {
      const page = await this.auditLog.page(this.filters());
      // Filters changed meanwhile: a newer request shows its own entries.
      if (request !== this.request) {
        return;
      }
      await this.addNames(page.entries);
      if (request !== this.request) {
        return;
      }
      this.entries.set(page.entries);
      this.next = page.next;
      this.hasMore.set(page.next !== null);
      this.state.set('ready');
    } catch (error) {
      if (request === this.request) {
        this.failed(error);
      }
    } finally {
      done();
    }
  }

  /** The next page, after those on show. */
  protected async showMore(): Promise<void> {
    if (this.loadingMore() || !this.next) {
      return;
    }
    const request = this.request;
    const done = this.pendingTasks.add();
    this.loadingMore.set(true);
    this.moreError.set(false);
    try {
      const page = await this.auditLog.page(this.filters(), this.next);
      if (request === this.request) {
        await this.addNames(page.entries);
      }
      if (request === this.request) {
        this.entries.update((entries) => [...entries, ...page.entries]);
        this.next = page.next;
        this.hasMore.set(page.next !== null);
      }
    } catch {
      // The entries on show stay.
      this.moreError.set(request === this.request);
    } finally {
      this.loadingMore.set(false);
      done();
    }
  }

  protected setActor(value: string | null): void {
    this.actor.set(value ?? null);
    void this.load();
  }

  protected setAction(value: AuditAction | null): void {
    this.action.set(value ?? null);
    void this.load();
  }

  /** Reads again once both days are picked, or the days are cleared. */
  protected setRange(value: (Date | null)[] | null): void {
    const days = value?.some(Boolean) ? value : null;
    this.range.set(days);
    if (!days || (days[0] && days[1])) {
      void this.load();
    }
  }

  /** Closing the calendar with one day picked means that day alone. */
  protected closeRange(): void {
    const days = this.range();
    if (days?.[0] && !days[1]) {
      this.range.set([days[0], days[0]]);
      void this.load();
    }
  }

  protected clearFilters(): void {
    this.actor.set(null);
    this.action.set(null);
    this.range.set(null);
    void this.load();
  }

  private filters(): AuditFilters {
    const [from = null, to = null] = this.range() ?? [];
    return { actor: this.actor(), action: this.action(), from, to: to ?? from };
  }

  /** The admins for the filter. If they cannot be read, the log still shows, unfiltered by admin. */
  private async loadActors(): Promise<void> {
    const done = this.pendingTasks.add();
    try {
      this.actors.set(await this.auditLog.actors());
    } catch {
      this.actors.set([]);
    } finally {
      done();
    }
  }

  /** Names for the members the entries are about; without them the entry says so plainly. */
  private async addNames(entries: AuditEntry[]): Promise<void> {
    const uids = [
      ...new Set(
        entries
          .filter(({ target }) => target?.type === 'member' && !this.lookedUp.has(target.id))
          .map(({ target }) => target!.id),
      ),
    ];
    if (uids.length === 0) {
      return;
    }
    try {
      const found = await this.auditLog.memberNames(uids);
      uids.forEach((uid) => this.lookedUp.add(uid));
      this.memberNames.update((names) => new Map([...names, ...found]));
    } catch {
      // The entries show without the names, which the next page tries again.
    }
  }

  private failed(error: unknown): void {
    const code = (error as { code?: string } | null)?.code;
    // The rules refuse a member, or an admin whose sign-in has ended (firestore.rules).
    if (code === 'permission-denied') {
      this.state.set('denied');
      return;
    }
    if (code === 'failed-precondition') {
      // A missing index (firestore.indexes.json): Firestore's message links to it.
      console.error('Audit log query needs an index', error);
    }
    this.loadError.set(code === 'unavailable' ? UNREACHABLE : SOMETHING_WENT_WRONG);
    this.state.set('error');
  }

  protected actorName(entry: AuditEntry): string {
    return entry.actor.name ?? entry.actor.email ?? 'An admin';
  }

  protected actionText(entry: AuditEntry): string {
    return actionLabel(entry.action);
  }

  protected details(entry: AuditEntry): string[] {
    return detailLines(entry);
  }

  /** What the entry acted on, or null for an action without one, such as an export. */
  protected subject(entry: AuditEntry): Subject | null {
    const target = entry.target;
    if (!target) {
      return null;
    }
    const email = typeof entry.details?.['email'] === 'string' ? entry.details['email'] : null;
    switch (target.type) {
      case 'member': {
        const name = this.memberNames().get(target.id);
        if (name) {
          return { text: name, link: ['/admin/members', target.id] };
        }
        // The log keeps no member's name, so once the account is gone nothing names them.
        const deleted = entry.action === 'member.delete' || entry.action === 'account.devDelete';
        return {
          text: deleted ? (email ?? 'A deleted account') : 'A member no longer on record',
          link: null,
        };
      }
      case 'admin':
        return { text: this.actorLabels().get(target.id) ?? email ?? 'An admin', link: null };
      case 'constitution': {
        const version = entry.details?.['version'];
        return { text: version ? `Version ${version}` : 'A constitution version', link: null };
      }
      default:
        return null;
    }
  }
}
