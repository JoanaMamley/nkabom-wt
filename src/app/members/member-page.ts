import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ConfirmationService } from 'primeng/api';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { Tag } from 'primeng/tag';

import { ApiError } from '../core/api';
import { type MemberDetail, Members, STATUS_LABELS, STATUS_SEVERITIES } from '../core/members';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import type { MemberDetails, MemberStatus } from '../core/profile';
import { ProfileForm } from '../profile-form/profile-form';

/**
 * - loading: until the record is known.
 * - missing: there is no such member, as when the account has been deleted.
 * - denied: the rules refused the read (not an admin, or the sign-in has ended).
 * - view: the record, with what the admin can do to it.
 * - edit: the details in the profile form.
 * - error: the record could not be read.
 */
type State = 'loading' | 'missing' | 'denied' | 'view' | 'edit' | 'error';

/**
 * One member's full record (FR-3.5, NKB-402), opened from the Members list: their photo, name,
 * email, details, status, and when each step happened, from registering to the last update.
 * Admins edit the details, all but the photo, which only the member changes, in the profile form,
 * and deactivate an active member or reactivate a deactivated one (FR-3.8). The Worker
 * (worker/src/member-records.ts) makes each change and records it in the audit log with the
 * admin and the time. Pending registrations are decided on the Registrations page.
 */
@Component({
  selector: 'app-member-page',
  imports: [ButtonDirective, ButtonLabel, ConfirmDialog, DatePipe, ProfileForm, RouterLink, Tag],
  providers: [ConfirmationService],
  templateUrl: './member-page.html',
  styleUrl: './member-page.scss',
})
export class MemberPage implements OnInit {
  private readonly members = inject(Members);
  private readonly confirmation = inject(ConfirmationService);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly uid = inject(ActivatedRoute).snapshot.paramMap.get('uid') ?? '';

  protected readonly state = signal<State>('loading');
  protected readonly member = signal<MemberDetail | null>(null);
  protected readonly photoUrl = signal<string | null>(null);
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  /** Deactivating or reactivating, while it runs. */
  protected readonly busy = signal(false);
  /** What the last change did, or why it failed. */
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly unreachable = UNREACHABLE;

  /** Given to the profile form, which calls it with the fields that changed. */
  protected readonly saveChanges = async (changes: Partial<MemberDetails>): Promise<void> => {
    const { changed } = await this.members.edit(this.uid, changes);
    this.done.set(
      changed.length > 0 ? 'The changes are saved.' : 'Nothing was changed, so nothing was saved.',
    );
  };

  ngOnInit(): void {
    void this.load();
  }

  /** Tracked, so the app is not stable (as tests wait for) until the record has loaded. */
  protected async load(): Promise<void> {
    const done = this.pendingTasks.add();
    try {
      await this.read();
    } finally {
      done();
    }
  }

  private async read(): Promise<void> {
    this.state.set('loading');
    try {
      const member = await this.members.get(this.uid);
      this.member.set(member);
      if (!member) {
        this.state.set('missing');
        return;
      }
      this.state.set('view');
      // The photo is a nicety: without it the record still shows.
      if (member.photoPath) {
        this.photoUrl.set(await this.members.photoUrl(member.photoPath).catch(() => null));
      }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'permission-denied') {
        this.state.set('denied');
        return;
      }
      this.loadError.set(code === 'unavailable' ? UNREACHABLE : SOMETHING_WENT_WRONG);
      this.state.set('error');
    }
  }

  protected name(member: MemberDetail): string {
    return `${member.firstNames} ${member.surname}`;
  }

  protected statusLabel(member: MemberDetail): string {
    return STATUS_LABELS[member.status];
  }

  protected statusSeverity(member: MemberDetail): (typeof STATUS_SEVERITIES)[MemberStatus] {
    return STATUS_SEVERITIES[member.status];
  }

  protected edit(): void {
    this.done.set(null);
    this.error.set(null);
    this.state.set('edit');
  }

  protected async saved(): Promise<void> {
    const message = this.done();
    await this.read();
    this.done.set(message);
  }

  protected cancelled(): void {
    this.state.set('view');
  }

  protected confirmDeactivate(member: MemberDetail): void {
    const name = this.name(member);
    this.confirmation.confirm({
      header: `Deactivate ${name}?`,
      message: `${name} will be taken out of the mentor directory, and when they log in will see only a page saying their membership is deactivated. You can reactivate them later.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Deactivate',
      rejectLabel: 'Cancel',
      acceptButtonProps: { severity: 'danger' },
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: () =>
        void this.change(() => this.members.deactivate(this.uid), `${name} is deactivated.`),
    });
  }

  protected confirmReactivate(member: MemberDetail): void {
    const name = this.name(member);
    this.confirmation.confirm({
      header: `Reactivate ${name}?`,
      message: `${name} will be an active member again, listed in the mentor directory, with every member page open to them.`,
      icon: 'pi pi-question-circle',
      acceptLabel: 'Reactivate',
      rejectLabel: 'Cancel',
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: () =>
        void this.change(() => this.members.reactivate(this.uid), `${name} is active again.`),
    });
  }

  private async change(action: () => Promise<void>, outcome: string): Promise<void> {
    this.busy.set(true);
    this.done.set(null);
    this.error.set(null);
    try {
      await action();
      await this.read();
      this.done.set(outcome);
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      // Another admin may have changed it first, or the account been deleted: show the record
      // as it is now.
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        await this.read();
      }
    }
    this.busy.set(false);
  }
}
