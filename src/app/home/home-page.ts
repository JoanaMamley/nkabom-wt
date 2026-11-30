import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { UNREACHABLE } from '../core/messages';
import { MyProfile } from '../core/profile';
import { type Me, Session } from '../core/session';
import { ProfileForm } from '../profile-form/profile-form';

/**
 * - loading: until the role and, for a member, the profile are known.
 * - register: a member with no profile yet fills in the registration form (FR-2.1, NKB-301).
 * - pending: a member whose registration awaits approval (FR-2.9).
 * - ready: everyone else.
 * - error: the role or profile could not be loaded.
 */
type State = 'loading' | 'register' | 'pending' | 'ready' | 'error';

/**
 * Where a logged-in account lands. A member who has not registered gets the registration form
 * here, as the first thing after their first login (FR-2.1); one awaiting approval is told so,
 * until the waiting page (NKB-306) and the member pages replace this.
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
  protected readonly unreachable = UNREACHABLE;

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
      const profile = await this.profile.load(me.uid);
      this.firstNames.set(profile?.firstNames ?? null);
      this.state.set(!profile ? 'register' : profile.status === 'pending' ? 'pending' : 'ready');
    } catch {
      // A 401 has logged out already; otherwise offline, or the Worker or Firestore failing.
      this.state.set('error');
    }
  }

  protected registered(): void {
    this.state.set('pending');
    window.scrollTo({ top: 0 });
  }

  protected async logOut(): Promise<void> {
    await this.session.logOut();
    await this.router.navigateByUrl('/login');
  }
}
