import { Component, computed, effect, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { ConstitutionGate } from '../core/constitution-gate';
import { Membership } from '../core/membership';
import { UNREACHABLE } from '../core/messages';
import { type MemberStatus } from '../core/profile';
import { type Me, Session } from '../core/session';
import { ConstitutionAcceptance } from '../constitution/constitution-acceptance';
import { DeleteAccount } from '../delete-account/delete-account';
import { ProfileForm } from '../profile-form/profile-form';

/**
 * - loading: until the role and, for a member, the profile are known.
 * - register: a member with no profile yet fills in the registration form (FR-2.1, NKB-301).
 * - pending: a member whose registration awaits approval: their waiting page (FR-2.9, NKB-306).
 * - rejected: a member whose registration was not approved.
 * - deactivated: a member whose membership an admin has deactivated.
 * - accept: a member or admin who has a new constitution version to accept (FR-6.9, NKB-703).
 * - ready: an approved member, or an admin.
 * - error: the role or profile could not be loaded.
 */
type State =
  'loading' | 'register' | 'pending' | 'rejected' | 'deactivated' | 'accept' | 'ready' | 'error';

const STATES: Record<MemberStatus, State> = {
  pending: 'pending',
  active: 'ready',
  rejected: 'rejected',
  deactivated: 'deactivated',
};

/**
 * Where a logged-in account lands. A member who has not registered gets the registration form
 * here, as the first thing after their first login (FR-2.1); one awaiting approval gets the
 * waiting page, the only page besides My profile and the constitution they may open until
 * approved (FR-2.9, NKB-306, core/guards.ts). It follows the member's profile as Membership watches
 * it, so an admin's decision shows at once, without a reload (NKB-307). Once a new constitution
 * version is published, a member or admin who has not accepted it gets only that version and the
 * accept button here (NKB-703, core/constitution-gate.ts).
 */
@Component({
  selector: 'app-home-page',
  imports: [ConstitutionAcceptance, DeleteAccount, ProfileForm, RouterLink],
  templateUrl: './home-page.html',
})
export class HomePage implements OnInit {
  private readonly accounts = inject(Accounts);
  private readonly api = inject(Api);
  private readonly membership = inject(Membership);
  private readonly gate = inject(ConstitutionGate);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly pendingTasks = inject(PendingTasks);

  /** Loading the role, and for a member the first answer about their profile. */
  private readonly phase = signal<'loading' | 'loaded' | 'error'>('loading');
  protected readonly member = signal(false);
  /** Set once the registration is sent, until the profile it made arrives. */
  private readonly sent = signal(false);

  protected readonly state = computed<State>(() => {
    const phase = this.phase();
    if (phase !== 'loaded') {
      return phase;
    }
    // Admins are not members and have no profile to fill in (FR-1.5).
    if (!this.member()) {
      return this.gate.mustAccept() ? 'accept' : 'ready';
    }
    const profile = this.membership.profile();
    if (profile === undefined) {
      return 'loading';
    }
    // Only a pending or approved member's (ConstitutionGate).
    if (this.gate.mustAccept()) {
      return 'accept';
    }
    if (!profile) {
      return this.sent() ? 'pending' : 'register';
    }
    return STATES[profile.status];
  });

  protected readonly email = signal<string | null>(null);
  /** Whether to offer managing admins (FR-1.6, FR-1.7), which only a Primary Admin can. */
  protected readonly primaryAdmin = signal(false);
  /** An approved member's first names, to greet them (NKB-304). */
  protected readonly firstNames = computed(() => this.membership.profile()?.firstNames ?? null);
  /** Set when the approval arrived while the page was open, to say so. */
  protected readonly justApproved = signal(false);
  protected readonly unreachable = UNREACHABLE;

  constructor() {
    // A pending registration turning active while the page is open.
    let waiting = false;
    effect(() => {
      const state = this.state();
      if (state === 'pending') {
        waiting = true;
      } else if (state === 'ready' && waiting) {
        this.justApproved.set(true);
        waiting = false;
      } else if (state !== 'loading') {
        waiting = false;
      }
    });
  }

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.phase.set('loading');
    try {
      const user = await this.accounts.currentUser();
      this.email.set(user?.email ?? null);
      const me = await this.api.get<Me>('/v1/me');
      this.primaryAdmin.set(me.role === 'primaryAdmin');
      this.member.set(me.role === 'member');
      if (me.role === 'member') {
        await this.membership.watch(me.uid);
      }
      await this.gate.ensure(me.uid, me.role);
      this.phase.set('loaded');
    } catch {
      // A 401 has logged out already; otherwise offline, or the Worker or Firestore failing.
      this.phase.set('error');
    }
  }

  protected registered(): void {
    this.sent.set(true);
    // Shown at once, before the watch brings the new profile.
    window.scrollTo({ top: 0 });
  }

  protected async logOut(): Promise<void> {
    await this.session.logOut();
    await this.router.navigateByUrl('/login');
  }
}
