import { Component, DestroyRef, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { UNREACHABLE } from '../core/messages';
import { type MemberRecord, MyProfile } from '../core/profile';
import { type Me, Session } from '../core/session';
import { ProfileForm } from '../profile-form/profile-form';

/**
 * - loading: until the role and, for a member, the profile are known.
 * - register: a member with no profile yet fills in the registration form (FR-2.1, NKB-301).
 * - pending: a member whose registration awaits approval (FR-2.9).
 * - rejected: a member whose registration was not approved.
 * - ready: everyone else.
 * - error: the role or profile could not be loaded.
 */
type State = 'loading' | 'register' | 'pending' | 'rejected' | 'ready' | 'error';

/**
 * Where a logged-in account lands. A member who has not registered gets the registration form
 * here, as the first thing after their first login (FR-2.1); one awaiting approval is told so,
 * until the waiting page (NKB-306) and the member pages replace this. While a registration is
 * pending the page watches the member's profile, so an admin's decision shows at once, without a
 * reload (NKB-307).
 */
@Component({
  selector: 'app-home-page',
  imports: [ProfileForm, RouterLink],
  templateUrl: './home-page.html',
})
export class HomePage implements OnInit {
  private readonly accounts = inject(Accounts);
  private readonly api = inject(Api);
  private readonly profile = inject(MyProfile);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly state = signal<State>('loading');
  protected readonly email = signal<string | null>(null);
  /** Whether to offer managing admins (FR-1.6, FR-1.7), which only a Primary Admin can. */
  protected readonly primaryAdmin = signal(false);
  /** An approved member's first names, to greet them (NKB-304). */
  protected readonly firstNames = signal<string | null>(null);
  /** Set when the approval arrived while the page was open, to say so. */
  protected readonly justApproved = signal(false);
  protected readonly unreachable = UNREACHABLE;

  private uid: string | null = null;
  private stopWatching: (() => void) | undefined;
  private watching = false;
  /** Set once the page is gone, so a watch that starts late stops at once. */
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.stopWatch();
    });
  }

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const user = await this.accounts.currentUser();
      this.email.set(user?.email ?? null);
      const me = await this.api.get<Me>('/v1/me');
      this.primaryAdmin.set(me.role === 'primaryAdmin');
      // Admins are not members and have no profile to fill in (FR-1.5).
      if (me.role !== 'member') {
        this.state.set('ready');
        return;
      }
      this.uid = me.uid;
      const profile = await this.profile.load(me.uid);
      this.firstNames.set(profile?.firstNames ?? null);
      this.show(profile);
    } catch {
      // A 401 has logged out already; otherwise offline, or the Worker or Firestore failing.
      this.state.set('error');
    }
  }

  protected registered(): void {
    this.state.set('pending');
    void this.watchDecision();
    window.scrollTo({ top: 0 });
  }

  /** The state for a member's profile, watching it while it waits for a decision. */
  private show(profile: MemberRecord | null): void {
    if (!profile) {
      this.state.set('register');
    } else if (profile.status === 'pending') {
      this.state.set('pending');
      void this.watchDecision();
    } else {
      this.state.set(profile.status === 'rejected' ? 'rejected' : 'ready');
    }
  }

  /** FR-2.9: shows an admin's decision as soon as it is made, then stops watching. */
  private async watchDecision(): Promise<void> {
    // Set before the wait, so a second call while the first starts does not watch twice.
    if (!this.uid || this.watching) {
      return;
    }
    this.watching = true;
    let stop: () => void;
    try {
      stop = await this.profile.watch(this.uid, (profile) => {
        if (this.state() !== 'pending' || !profile || profile.status === 'pending') {
          return;
        }
        this.firstNames.set(profile.firstNames);
        this.justApproved.set(profile.status === 'active');
        this.show(profile);
        this.stopWatch();
      });
    } catch {
      // Without the watch, the page still shows the decision once reloaded.
      this.watching = false;
      return;
    }
    if (this.destroyed || this.state() !== 'pending') {
      stop();
      this.watching = false;
      return;
    }
    this.stopWatching = stop;
  }

  private stopWatch(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.watching = false;
  }

  protected async logOut(): Promise<void> {
    await this.session.logOut();
    await this.router.navigateByUrl('/login');
  }
}
