import { Component, computed, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MeterGroup } from 'primeng/metergroup';
import { ProgressBar } from 'primeng/progressbar';
import { TableModule } from 'primeng/table';

import { type Member, Members, summarize } from '../core/members';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import { PendingRegistrations } from '../core/pending-registrations';

type State = 'loading' | 'ready' | 'denied' | 'error';

/**
 * The admins' dashboard (FR-3.9, NKB-403): how many approved members there are, students and
 * graduates, members per graduation year, and registrations waiting for approval. The counts are
 * worked out from the same list as the Members page (Members.list), so they always match it, and
 * the pending count is the live one beside Registrations in the sidebar (PendingRegistrations),
 * which changes as each registration is decided. Each count opens the list it counts.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [MeterGroup, ProgressBar, RouterLink, TableModule],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
  // Each count, its label and its hint read as separate words, on screen readers too.
  preserveWhitespaces: true,
})
export class DashboardPage implements OnInit {
  private readonly members = inject(Members);
  private readonly pendingRegistrations = inject(PendingRegistrations);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly router = inject(Router);

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  protected readonly all = signal<Member[]>([]);
  protected readonly refreshing = signal(false);
  protected readonly refreshError = signal(false);

  protected readonly summary = computed(() => summarize(this.all()));

  /** Live while it is known; the list's own count until then. */
  protected readonly pending = computed(
    () => this.pendingRegistrations.count() ?? this.summary().byStatus.pending,
  );

  /**
   * Students and graduates as percentages of the approved members, for the meter, adding up to
   * 100. Percentages rather than counts, as the meter tells screen readers its total as a
   * percentage of its maximum, which must then be 100.
   */
  protected readonly stages = computed(() => {
    const { members, students } = this.summary();
    const studentShare = members ? Math.round((students / members) * 100) : 0;
    return [
      { label: 'Students', value: studentShare, color: 'var(--color-primary)' },
      {
        label: 'Graduates or working',
        value: members ? 100 - studentShare : 0,
        color: 'var(--color-brand-from)',
      },
    ];
  });

  /** The biggest year's count, which fills its bar. */
  protected readonly biggestYear = computed(() =>
    Math.max(1, ...this.summary().perYear.map(({ count }) => count)),
  );

  ngOnInit(): void {
    void this.load();
  }

  /** Tracked, so the app is not stable (as tests wait for) until the counts are in. */
  protected async load(): Promise<void> {
    const done = this.pendingTasks.add();
    this.state.set('loading');
    try {
      this.all.set(await this.members.list());
      this.state.set('ready');
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'permission-denied') {
        this.state.set('denied');
      } else {
        this.loadError.set(code === 'unavailable' ? UNREACHABLE : SOMETHING_WENT_WRONG);
        this.state.set('error');
      }
    } finally {
      done();
    }
  }

  /** Reads the list again now, as the Members page's Refresh does. */
  protected async refresh(): Promise<void> {
    const done = this.pendingTasks.add();
    this.refreshing.set(true);
    this.refreshError.set(false);
    try {
      this.all.set(await this.members.list(true));
    } catch {
      // The counts already on show stay.
      this.refreshError.set(true);
    } finally {
      this.refreshing.set(false);
      done();
    }
  }

  /** The bar's length for a year: its share of the biggest year. */
  protected share(count: number): number {
    return Math.round((count / this.biggestYear()) * 100);
  }

  /**
   * Opens the Members page on the approved members, or those of one graduation year, which is
   * what each count counts.
   */
  protected async showMembers(graduationYear: number | null = null): Promise<void> {
    const view = await this.members.view();
    view.search.set('');
    view.status.set('active');
    view.graduationYear.set(graduationYear);
    view.first.set(0);
    await this.router.navigateByUrl('/admin/members');
  }

  /** Opens the Members page on every record with the given status. */
  protected async showStatus(status: 'rejected' | 'deactivated'): Promise<void> {
    const view = await this.members.view();
    view.search.set('');
    view.status.set(status);
    view.graduationYear.set(null);
    view.first.set(0);
    await this.router.navigateByUrl('/admin/members');
  }
}
