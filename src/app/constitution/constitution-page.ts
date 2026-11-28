import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { Constitution, type ConstitutionVersion } from '../core/constitution';
import { UNREACHABLE } from '../core/messages';
import { ConstitutionReader } from './constitution-reader';

type State = 'loading' | 'ready' | 'none' | 'missing' | 'error';

/**
 * The constitution page (FR-6.1 to FR-6.3, NKB-701), for every logged-in account: the current
 * version, with its number and effective date, a table of contents, a search and a PDF download.
 * At /admin/constitution/versions/:id it shows an earlier version from the admins' archive
 * (NKB-702) instead, saying so.
 */
@Component({
  selector: 'app-constitution-page',
  imports: [ConstitutionReader, DatePipe, RouterLink],
  template: `
    <article class="page constitution">
      @if (fromArchive) {
        <p class="no-print">
          <a routerLink="/admin/constitution">Back to constitution versions</a>
        </p>
      }
      <h1>Constitution</h1>
      @switch (state()) {
        @case ('loading') {
          <p>Loading…</p>
        }
        @case ('none') {
          <p>The constitution has not been published yet.</p>
        }
        @case ('missing') {
          <p>There is no such version of the constitution.</p>
        }
        @case ('error') {
          <p class="form-error" role="alert">{{ unreachable }}</p>
          <div class="actions">
            <button type="button" (click)="load()">Try again</button>
          </div>
        }
        @case ('ready') {
          @if (version(); as shown) {
            <p class="meta">
              @if (archived()) {
                <strong>An earlier version, no longer in use.</strong>
              }
              Version {{ shown.version }}, in effect from
              {{ shown.effectiveDate | date: 'd MMMM y' }}.
            </p>
            <app-constitution-reader [text]="shown.text" />
          }
        }
      }
    </article>
  `,
  styles: `
    .constitution {
      max-width: 64rem;
    }
    .meta {
      color: var(--color-text-muted);
    }
  `,
})
export class ConstitutionPage implements OnInit {
  private readonly constitution = inject(Constitution);
  private readonly pendingTasks = inject(PendingTasks);
  /** The archived version's ID, at /admin/constitution/versions/:id. */
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id');

  protected readonly state = signal<State>('loading');
  protected readonly version = signal<ConstitutionVersion | null>(null);
  /** Whether the version shown is not the current one. */
  protected readonly archived = signal(false);
  protected readonly fromArchive = this.id !== null;
  protected readonly unreachable = UNREACHABLE;

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const index = await this.constitution.loadIndex();
      if (!index) {
        this.state.set('none');
        return;
      }
      const id = this.id ?? index.current.id;
      const version = await this.constitution.loadVersion(id);
      if (!version) {
        this.state.set('missing');
        return;
      }
      this.version.set(version);
      this.archived.set(id !== index.current.id);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }
}
