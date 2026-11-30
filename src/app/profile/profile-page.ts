import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonDirective, ButtonLabel } from 'primeng/button';

import { Api, ApiError } from '../core/api';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import { type Me } from '../core/session';
import {
  EDITABLE_STATUSES,
  type MemberRecord,
  type MemberStatus,
  MyProfile,
} from '../core/profile';
import { ProfileForm } from '../profile-form/profile-form';

/**
 * - loading: until the profile is known.
 * - none: the account has not registered, so there is nothing to show yet.
 * - admin: an admin, who is not a member and has no profile (FR-1.5).
 * - view: the details, with ways to edit or confirm them.
 * - edit: the details in the profile form.
 * - error: the profile could not be loaded.
 */
type State = 'loading' | 'none' | 'admin' | 'view' | 'edit' | 'error';

const STATUS_LABELS: Record<MemberStatus, string> = {
  pending: 'Waiting for an admin to approve your registration',
  active: 'Approved',
  rejected: 'Registration not approved',
  deactivated: 'Deactivated',
};

/**
 * The member's own details (FR-2.4, FR-2.5, NKB-304): their photo, name, date of birth, whether
 * they are a student or working, course or occupation and graduation year, with when they were
 * last updated. Pending and active members can edit them in the profile form, or confirm they are
 * still right, which moves the last-updated time on without changing anything; the Worker
 * (worker/src/members.ts) keeps the directory in step. A rejected or deactivated member's details
 * are for the admins to change.
 */
@Component({
  selector: 'app-profile-page',
  imports: [ButtonDirective, ButtonLabel, DatePipe, ProfileForm, RouterLink],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.scss',
})
export class ProfilePage implements OnInit {
  private readonly api = inject(Api);
  private readonly profile = inject(MyProfile);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly state = signal<State>('loading');
  protected readonly member = signal<MemberRecord | null>(null);
  protected readonly photoUrl = signal<string | null>(null);
  /** What the last action did, or why it failed. */
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly confirming = signal(false);
  protected readonly unreachable = UNREACHABLE;
  protected readonly statusLabels = STATUS_LABELS;

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      // From the Worker, as the home page does, so a failure shows as one rather than as a role.
      const me = await this.api.get<Me>('/v1/me');
      if (me.role !== 'member') {
        this.state.set('admin');
        return;
      }
      const member = await this.profile.load(me.uid);
      this.member.set(member);
      if (!member) {
        this.state.set('none');
        return;
      }
      // The photo is a nicety: without it the details still show.
      this.photoUrl.set(await this.profile.photoUrl(member.photoPath).catch(() => null));
      this.state.set('view');
    } catch {
      this.state.set('error');
    }
  }

  protected editable(member: MemberRecord): boolean {
    return EDITABLE_STATUSES.includes(member.status);
  }

  protected edit(): void {
    this.done.set(null);
    this.error.set(null);
    this.state.set('edit');
  }

  protected async saved(): Promise<void> {
    await this.load();
    this.done.set('Your changes are saved.');
  }

  protected cancelled(): void {
    this.state.set('view');
  }

  /** FR-2.5: the details are still right, so only the last-updated time changes. */
  protected async confirm(): Promise<void> {
    this.confirming.set(true);
    this.done.set(null);
    this.error.set(null);
    try {
      await this.profile.edit({});
      await this.load();
      this.done.set('Thank you: your details are confirmed as up to date.');
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    }
    this.confirming.set(false);
  }
}
