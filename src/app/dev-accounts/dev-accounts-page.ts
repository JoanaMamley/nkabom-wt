import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { ConfirmationService } from 'primeng/api';
import { ButtonDirective, ButtonIcon, ButtonLabel } from 'primeng/button';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { InputText } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { Tag } from 'primeng/tag';

import { Api, ApiError } from '../core/api';
import { Members } from '../core/members';
import { SOMETHING_WENT_WRONG } from '../core/messages';

/** An account as GET /v1/dev/accounts lists it (DevAccountSummary in worker/src/dev-accounts.ts). */
export interface DevAccount {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  disabled: boolean;
  providers: string[];
  createdAt: number | null;
  lastLoginAt: number | null;
  role: 'member' | 'admin' | 'primaryAdmin' | null;
  self: boolean;
}

const ROLE_NAMES: Record<string, string> = {
  member: 'Member',
  admin: 'Admin',
  primaryAdmin: 'Primary Admin',
};

const PROVIDER_NAMES: Record<string, string> = { password: 'Password', 'google.com': 'Google' };

/**
 * For development and testing only (NKB-214): a Primary Admin sees every account and deletes test
 * ones, with everything kept about them. Only in local and staging builds (environment devTools),
 * and the Worker answers only where DEV_TOOLS is on (worker/src/dev-accounts.ts).
 */
@Component({
  selector: 'app-dev-accounts-page',
  imports: [
    ButtonDirective,
    ButtonIcon,
    ButtonLabel,
    ConfirmDialog,
    DatePipe,
    InputText,
    TableModule,
    Tag,
  ],
  providers: [ConfirmationService],
  templateUrl: './dev-accounts-page.html',
  styleUrl: './dev-accounts-page.scss',
})
export class DevAccountsPage implements OnInit {
  private readonly api = inject(Api);
  private readonly members = inject(Members);
  private readonly confirmation = inject(ConfirmationService);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly accounts = signal<DevAccount[] | null>(null);
  protected readonly search = signal('');
  protected readonly busy = signal<string | null>(null);
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  /** The accounts whose address has the search text. */
  protected readonly shown = computed(() => {
    const text = this.search().trim().toLowerCase();
    const all = this.accounts() ?? [];
    return text ? all.filter(({ email }) => email?.toLowerCase().includes(text)) : all;
  });

  ngOnInit(): void {
    void this.pendingTasks.run(() => this.load());
  }

  protected roleName(role: DevAccount['role']): string {
    return role ? ROLE_NAMES[role] : 'Not set up';
  }

  protected roleSeverity(role: DevAccount['role']): 'info' | 'warn' | 'danger' | 'secondary' {
    return role === 'primaryAdmin'
      ? 'danger'
      : role === 'admin'
        ? 'warn'
        : role === 'member'
          ? 'info'
          : 'secondary';
  }

  protected providerNames(providers: string[]): string {
    return providers.map((provider) => PROVIDER_NAMES[provider] ?? provider).join(', ') || '—';
  }

  protected confirmDelete(account: DevAccount): void {
    const name = account.email ?? 'this account';
    this.confirmation.confirm({
      header: 'Delete this account?',
      message: `${name} and everything kept about it (profile, photos, sessions) will be deleted. This cannot be undone.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Delete',
      rejectLabel: 'Cancel',
      acceptButtonProps: { severity: 'danger' },
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: () => void this.remove(account),
    });
  }

  private async remove(account: DevAccount): Promise<void> {
    this.busy.set(account.uid);
    this.done.set(null);
    this.error.set(null);
    try {
      await this.api.delete(`/v1/dev/accounts/${account.uid}`);
      // So the members list and dashboard no longer count it (NKB-403).
      this.members.forget();
      this.done.set(`${account.email ?? 'The account'} has been deleted.`);
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    }
    await this.load();
    this.busy.set(null);
  }

  private async load(): Promise<void> {
    try {
      const { accounts } = await this.api.get<{ accounts: DevAccount[] }>('/v1/dev/accounts');
      this.accounts.set(accounts);
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      this.accounts.set(this.accounts() ?? []);
    }
  }
}
