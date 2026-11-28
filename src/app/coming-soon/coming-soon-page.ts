import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import type { NavPage } from '../pages';

/**
 * The page for a sidebar entry not built yet (pages.ts): its name, "Coming soon", and what it will
 * be for (NKB-214). app.routes.ts gives it the entry as route data `page`.
 */
@Component({
  selector: 'app-coming-soon-page',
  template: `
    <section class="page coming-soon">
      <span class="pi {{ page.icon }} icon" aria-hidden="true"></span>
      <h1>{{ page.label }}</h1>
      <p class="badge">Coming soon</p>
      <p>{{ page.planned?.summary }}</p>
    </section>
  `,
  styles: `
    .coming-soon {
      text-align: center;
    }
    .icon {
      margin-top: 2rem;
      color: var(--color-accent);
      font-size: 2.5rem;
    }
    h1 {
      margin: 1rem 0 0.5rem;
    }
    .badge {
      display: inline-block;
      margin: 0 0 1rem;
      padding: 0.25rem 0.75rem;
      border-radius: 999px;
      background: var(--color-surface);
      color: var(--color-accent);
      font-weight: 600;
    }
  `,
})
export class ComingSoonPage {
  protected readonly page = inject(ActivatedRoute).snapshot.data['page'] as NavPage;
}
