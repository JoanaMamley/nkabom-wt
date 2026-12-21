import { DatePipe } from '@angular/common';
import { Component, effect, inject, PendingTasks, signal, untracked } from '@angular/core';
import { ButtonDirective, ButtonLabel } from 'primeng/button';

import { ApiError } from '../core/api';
import { Constitution, type ConstitutionVersion } from '../core/constitution';
import { ConstitutionGate } from '../core/constitution-gate';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import { CONSTITUTION_CHANGED } from '../core/profile';
import { ConstitutionReader } from './constitution-reader';

type State = 'loading' | 'ready' | 'error';

/**
 * What a member or admin sees, on Home, once a new version of the constitution is published and
 * until they accept it (FR-6.9, FR-6.11, NKB-703): that version, with its summary of changes, and
 * the accept button, and nothing else (ConstitutionGate keeps the other pages out of the way).
 * Accepting a version that was replaced meanwhile shows the newer one to read instead.
 */
@Component({
  selector: 'app-constitution-acceptance',
  imports: [ButtonDirective, ButtonLabel, ConstitutionReader, DatePipe],
  template: `
    <h1>The constitution has changed</h1>
    @switch (state()) {
      @case ('loading') {
        <p>Loading the new version…</p>
      }
      @case ('error') {
        <p class="form-error" role="alert">{{ unreachable }}</p>
        <div class="actions">
          <button type="button" (click)="load()">Try again</button>
        </div>
      }
      @case ('ready') {
        @if (version(); as shown) {
          <p>
            Version {{ shown.version }} of the constitution has been published, in effect from
            {{ shown.effectiveDate | date: 'd MMMM y' }}. Read it and accept it to carry on using
            Nkabom.
          </p>
          <h2>What changed</h2>
          <p class="summary">{{ shown.summary }}</p>
          <h2>Version {{ shown.version }}</h2>
          <app-constitution-reader [text]="shown.text" [printable]="false" />
          <div class="accept">
            @if (error(); as message) {
              <p class="form-error" role="alert">{{ message }}</p>
            }
            <button pButton type="button" [disabled]="busy()" [fluid]="true" (click)="accept()">
              <span pButtonLabel>{{
                busy() ? 'Accepting…' : 'I have read and accept version ' + shown.version
              }}</span>
            </button>
          </div>
        }
      }
    }
  `,
  styles: `
    .summary {
      white-space: pre-line;
    }
    .accept {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      margin-top: 1.5rem;
    }
  `,
})
export class ConstitutionAcceptance {
  private readonly constitution = inject(Constitution);
  private readonly gate = inject(ConstitutionGate);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly state = signal<State>('loading');
  protected readonly version = signal<ConstitutionVersion | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly unreachable = UNREACHABLE;

  constructor() {
    // The version to accept, read again if a newer one replaces it.
    effect(() => {
      const id = this.gate.mustAccept()?.id;
      if (id && id !== untracked(this.version)?.id) {
        void this.pendingTasks.run(() => this.load());
      }
    });
  }

  protected async load(): Promise<void> {
    const id = this.gate.mustAccept()?.id;
    if (!id) {
      return;
    }
    this.state.set('loading');
    try {
      const version = await this.constitution.loadVersion(id);
      if (!version) {
        throw new Error(`No constitution version ${id}`);
      }
      this.version.set(version);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  protected async accept(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      // Home moves on by itself once it is accepted.
      await this.gate.accept();
    } catch (error) {
      if (error instanceof ApiError && error.code === CONSTITUTION_CHANGED) {
        await this.gate.refresh().catch(() => undefined);
      }
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    }
    this.busy.set(false);
  }
}
