import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { Message } from 'primeng/message';
import { Textarea } from 'primeng/textarea';

import { ApiError } from '../core/api';
import { Members } from '../core/members';
import { SOMETHING_WENT_WRONG } from '../core/messages';
import type { MemberStatus } from '../core/profile';
import {
  type Decision,
  MAX_REJECTION_REASON_LENGTH,
  type PendingRegistration,
  Registrations,
} from '../core/registrations';

type State = 'loading' | 'ready' | 'denied' | 'error';

/** A registration shown on the page, with its photo link once it has one. */
interface Shown extends PendingRegistration {
  photoUrl: string | null;
}

const STATUS_LABELS: Record<MemberStatus, string> = {
  pending: 'also waiting for approval',
  active: 'an approved member',
  rejected: 'a registration that was not approved',
  deactivated: 'a deactivated member',
};

/**
 * The pending registrations (FR-2.9, NKB-307), oldest first, where admins approve or reject each
 * one, with an optional reason for a rejection. A registration with the same name and date of
 * birth as another profile carries a warning (FR-2.6, NKB-305), and approving it asks the admin to
 * confirm it is a different person; it can still be approved. The Worker
 * (worker/src/registrations.ts) makes every check, records each decision in the audit log and
 * emails the member.
 */
@Component({
  selector: 'app-registrations-page',
  imports: [ButtonDirective, ButtonLabel, DatePipe, Dialog, FormsModule, Message, Textarea],
  templateUrl: './registrations-page.html',
  styleUrl: './registrations-page.scss',
})
export class RegistrationsPage implements OnInit {
  private readonly registrations = inject(Registrations);
  private readonly members = inject(Members);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly maxReasonLength = MAX_REJECTION_REASON_LENGTH;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly state = signal<State>('loading');
  protected readonly pending = signal<Shown[]>([]);
  /** The registration a decision is being made on, while it runs. */
  protected readonly busy = signal<string | null>(null);
  /** What the last decision did, or why it failed. */
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);

  /** The registration being rejected, while the reason dialog is open. */
  protected readonly rejecting = signal<Shown | null>(null);
  protected readonly reason = signal('');
  protected readonly rejectOpen = computed(() => this.rejecting() !== null);

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const pending = await this.registrations.list();
      this.pending.set(pending.map((registration) => ({ ...registration, photoUrl: null })));
      this.state.set('ready');
      // The photos after the list, each on its own, so one that fails leaves the rest.
      for (const registration of pending) {
        void this.registrations
          .photoUrl(registration.photoPath)
          .then((url) =>
            this.pending.update((shown) =>
              shown.map((item) =>
                item.uid === registration.uid ? { ...item, photoUrl: url } : item,
              ),
            ),
          )
          .catch(() => undefined);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        this.state.set('denied');
        return;
      }
      this.loadError.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      this.state.set('error');
    }
  }

  protected name(registration: { firstNames: string; surname: string }): string {
    return `${registration.firstNames} ${registration.surname}`;
  }

  protected approve(registration: Shown): Promise<void> {
    const name = this.name(registration);
    // FR-2.6: only a warning, but the admin says it is a different person.
    if (
      registration.duplicates.length > 0 &&
      !confirm(
        `${name} has the same name and date of birth as another profile. Approve only if you are sure this is a different person. Approve ${name}?`,
      )
    ) {
      return Promise.resolve();
    }
    return this.decide(
      registration,
      () => this.registrations.approve(registration.uid),
      'approved',
    );
  }

  protected openReject(registration: Shown): void {
    this.reason.set('');
    this.rejecting.set(registration);
  }

  protected closeReject(): void {
    this.rejecting.set(null);
  }

  protected async confirmReject(): Promise<void> {
    const registration = this.rejecting();
    if (!registration) {
      return;
    }
    this.rejecting.set(null);
    await this.decide(
      registration,
      () => this.registrations.reject(registration.uid, this.reason()),
      'rejected',
    );
  }

  private async decide(
    registration: Shown,
    action: () => Promise<Decision>,
    outcome: 'approved' | 'rejected',
  ): Promise<void> {
    const name = this.name(registration);
    this.busy.set(registration.uid);
    this.done.set(null);
    this.error.set(null);
    try {
      const { emailed } = await action();
      // The members list and dashboard show the new status once they read the list again.
      this.members.forget();
      this.pending.update((shown) => shown.filter(({ uid }) => uid !== registration.uid));
      this.done.set(
        `${name} is ${outcome}.` +
          (emailed
            ? ' They have been emailed.'
            : ' The email to them could not be sent, so let them know another way.'),
      );
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      // Another admin got there first, or the registration is gone: drop it from the list.
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        this.members.forget();
        this.pending.update((shown) => shown.filter(({ uid }) => uid !== registration.uid));
      }
    }
    this.busy.set(null);
  }
}
