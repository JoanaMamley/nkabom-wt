import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { ButtonDirective, ButtonLabel } from 'primeng/button';

import { AccountDeletion, type DeletionRequestSummary } from '../core/account-deletion';
import { ApiError } from '../core/api';
import { Members } from '../core/members';
import { SOMETHING_WENT_WRONG } from '../core/messages';
import type { MemberStatus } from '../core/profile';
import { RecentSignIn } from '../core/recent-sign-in';

type State = 'loading' | 'ready' | 'denied' | 'error';

const STATUS_LABELS: Record<MemberStatus, string> = {
  pending: 'Registration waiting for approval',
  active: 'Approved member',
  rejected: 'Registration not approved',
  deactivated: 'Deactivated member',
};

/**
 * The members' requests to delete their accounts (FR-2.8, NKB-309), oldest first, each to carry
 * out within 30 days, as the privacy notice promises. Deleting removes the login, the profile,
 * the directory entry, the photos and every other record of the account (worker/src/
 * account-deletion.ts), cannot be undone, and so asks the admin to confirm and, if their sign-in
 * is not recent, to sign in again (NKB-213). The member is emailed once it is done.
 */
@Component({
  selector: 'app-deletion-requests-page',
  imports: [ButtonDirective, ButtonLabel, DatePipe],
  template: `
    <section class="page deletion-requests">
      <h1>Deletion requests</h1>
      @switch (state()) {
        @case ('loading') {
          <p>Loading…</p>
        }
        @case ('denied') {
          <p>Only admins can carry out deletion requests.</p>
        }
        @case ('error') {
          <p class="form-error" role="alert">{{ loadError() }}</p>
          <div class="actions">
            <button type="button" (click)="load()">Try again</button>
          </div>
        }
        @case ('ready') {
          <p>
            @if (requests().length === 0) {
              No members have asked to delete their accounts.
            } @else {
              Delete each account within 30 days of the request, as the privacy notice promises. The
              member can still cancel until you do.
            }
          </p>

          <!-- Always in the page, so screen readers announce what changes in them. -->
          <p class="status" role="status">{{ done() }}</p>
          <p class="form-error" role="alert">{{ error() }}</p>

          <ul class="requests">
            @for (request of requests(); track request.uid) {
              <li>
                <h2>{{ label(request) }}</h2>
                @if (request.name && request.email) {
                  <p class="muted">{{ request.email }}</p>
                }
                <p>
                  {{ request.status ? statusLabels[request.status] : 'Never registered' }}. Asked
                  {{ request.requestedAt | date: 'd MMMM y' }}; delete by
                  <strong>{{ deadline(request) | date: 'd MMMM y' }}</strong
                  >.
                </p>
                <button
                  pButton
                  type="button"
                  severity="danger"
                  [disabled]="busy() !== null"
                  [attr.aria-label]="'Delete the account of ' + label(request)"
                  (click)="complete(request)"
                >
                  <span pButtonLabel>{{
                    busy() === request.uid ? 'Deleting…' : 'Delete account'
                  }}</span>
                </button>
              </li>
            }
          </ul>
        }
      }
    </section>
  `,
  styles: `
    .deletion-requests {
      max-width: 40rem;
    }
    .requests {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .requests > li {
      padding: 1rem 0;
      border-bottom: 1px solid var(--color-border);
    }
    h2 {
      margin: 0 0 0.25rem;
      font-size: 1.0625rem;
      overflow-wrap: anywhere;
    }
    p {
      overflow-wrap: anywhere;
    }
    .muted {
      margin: 0;
      color: var(--color-text-muted);
    }
  `,
})
export class DeletionRequestsPage implements OnInit {
  private readonly deletion = inject(AccountDeletion);
  private readonly members = inject(Members);
  private readonly recentSignIn = inject(RecentSignIn);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly statusLabels = STATUS_LABELS;
  protected readonly state = signal<State>('loading');
  protected readonly requests = signal<DeletionRequestSummary[]>([]);
  /** The request being carried out, while it runs. */
  protected readonly busy = signal<string | null>(null);
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.requests.set(await this.deletion.list());
      this.state.set('ready');
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        this.state.set('denied');
        return;
      }
      this.loadError.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      this.state.set('error');
    }
  }

  protected label(request: DeletionRequestSummary): string {
    return request.name ?? request.email ?? 'An account';
  }

  /** The privacy notice promises deletion within 30 days of the request. */
  protected deadline(request: DeletionRequestSummary): Date {
    return new Date(request.requestedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
  }

  protected async complete(request: DeletionRequestSummary): Promise<void> {
    const name = this.label(request);
    if (
      this.busy() !== null ||
      !confirm(
        `Delete the account of ${name}, with their details and photo? This cannot be undone.`,
      )
    ) {
      return;
    }
    this.busy.set(request.uid);
    this.done.set(null);
    this.error.set(null);
    try {
      // Deleting cannot be undone, so it needs a recent sign-in, which this asks for if needed.
      const { emailed } = await this.recentSignIn.run(() => this.deletion.complete(request.uid));
      // The deleted member leaves the members list and dashboard once they read the list again.
      this.members.forget();
      this.requests.update((requests) => requests.filter(({ uid }) => uid !== request.uid));
      this.done.set(
        `The account of ${name} is deleted.` +
          (emailed
            ? ' They have been emailed.'
            : ' The email to them could not be sent, so let them know another way.'),
      );
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      // Cancelled by the member meanwhile: it is no longer waiting.
      if (error instanceof ApiError && error.status === 404) {
        this.requests.update((requests) => requests.filter(({ uid }) => uid !== request.uid));
      }
    }
    this.busy.set(null);
  }
}
