import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { Dialog } from 'primeng/dialog';

import { AccountDeletion } from '../core/account-deletion';
import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import { SOMETHING_WENT_WRONG } from '../core/messages';

type State = 'loading' | 'none' | 'requested' | 'error';

/**
 * Where a member asks for their account and data to be deleted (FR-2.8, NKB-309), on My profile
 * and, for a member whose only page is Home, there. The request goes to the admins, who delete
 * everything within 30 days, as the privacy notice promises; until then the member can cancel.
 */
@Component({
  selector: 'app-delete-account',
  imports: [ButtonDirective, ButtonLabel, DatePipe, Dialog],
  template: `
    <section class="delete-account" aria-labelledby="delete-account-title">
      <h2 id="delete-account-title">Delete my account</h2>
      @switch (state()) {
        @case ('loading') {
          <p>Loading…</p>
        }
        @case ('error') {
          <p class="form-error" role="alert">{{ loadError }}</p>
        }
        @case ('none') {
          <p>
            You can ask for your account to be deleted, with your details and photo. An admin
            deletes it within 30 days.
          </p>
          <button
            pButton
            type="button"
            severity="danger"
            [outlined]="true"
            (click)="open.set(true)"
          >
            <span pButtonLabel>Delete my account</span>
          </button>
        }
        @case ('requested') {
          <p class="requested">
            You asked on {{ requestedAt() | date: 'd MMMM y' }} for your account to be deleted. An
            admin will delete it, with your details and photo, within 30 days, and we will email you
            when it is done.
          </p>
          <button pButton type="button" [outlined]="true" [disabled]="busy()" (click)="cancel()">
            <span pButtonLabel>{{ busy() ? 'Cancelling…' : 'Cancel my request' }}</span>
          </button>
        }
      }
      <!-- Always in the page, so screen readers announce what changes in them. -->
      <p class="status" role="status">{{ done() }}</p>
      <p class="form-error" role="alert">{{ error() }}</p>
    </section>

    <p-dialog
      header="Delete your account?"
      [(visible)]="open"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: '32rem' }"
      [breakpoints]="{ '36rem': '95vw' }"
    >
      <p>If you go ahead, an admin will delete within 30 days:</p>
      <ul>
        <li>your login, so you can no longer log in</li>
        <li>your registration details and photo</li>
        <li>your entry in the mentor directory, and your birthday on the executives' calendar</li>
      </ul>
      <p>
        You can cancel until then. Backup copies are deleted automatically within 30 days. We keep
        only a record that an admin deleted an account, without your details.
      </p>
      <ng-template #footer>
        <button pButton type="button" [outlined]="true" (click)="open.set(false)">
          <span pButtonLabel>Keep my account</span>
        </button>
        <button pButton type="button" severity="danger" [disabled]="busy()" (click)="ask()">
          <span pButtonLabel>{{ busy() ? 'Sending…' : 'Ask to delete my account' }}</span>
        </button>
      </ng-template>
    </p-dialog>
  `,
  styles: `
    .delete-account {
      margin-top: 2.5rem;
      padding-top: 1.5rem;
      border-top: 1px solid var(--color-border);
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 1.125rem;
    }
    .status:empty,
    .form-error:empty {
      margin: 0;
    }
  `,
})
export class DeleteAccount implements OnInit {
  private readonly accounts = inject(Accounts);
  private readonly deletion = inject(AccountDeletion);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly state = signal<State>('loading');
  protected readonly requestedAt = signal<Date | null>(null);
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loadError =
    'Whether you have asked to delete your account could not be loaded.';

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until it has loaded.
    void this.pendingTasks.run(() => this.load());
  }

  private async load(): Promise<void> {
    try {
      const user = await this.accounts.currentUser();
      const requestedAt = user ? await this.deletion.requestedAt(user.uid) : null;
      this.requestedAt.set(requestedAt);
      this.state.set(requestedAt ? 'requested' : 'none');
    } catch {
      this.state.set('error');
    }
  }

  protected async ask(): Promise<void> {
    // Closed first, so a failure shows on the page rather than behind the dialog.
    this.open.set(false);
    await this.act(async () => {
      this.requestedAt.set(await this.deletion.request());
      this.state.set('requested');
      this.done.set('Your request is sent. An admin will delete your account within 30 days.');
    });
  }

  protected async cancel(): Promise<void> {
    await this.act(async () => {
      await this.deletion.cancel();
      this.requestedAt.set(null);
      this.state.set('none');
      this.done.set('Your request is cancelled, and your account stays.');
    });
  }

  private async act(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.done.set(null);
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    }
    this.busy.set(false);
  }
}
