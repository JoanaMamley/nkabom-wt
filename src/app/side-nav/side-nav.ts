import { Component, computed, inject, output } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';

import { Session } from '../core/session';
import { NAV_GROUPS } from '../pages';
import { ThemeToggle } from '../theme-toggle/theme-toggle';

/**
 * The left sidebar on logged-in pages: the pages the account may open, then the light and dark
 * mode toggle and Log out at the bottom.
 */
@Component({
  selector: 'app-side-nav',
  imports: [RouterLink, RouterLinkActive, ThemeToggle],
  templateUrl: './side-nav.html',
  styleUrl: './side-nav.scss',
})
export class SideNav {
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  /** When a link or Log out is chosen, so the menu on a phone can close. */
  readonly chosen = output<void>();

  protected readonly groups = computed(() => {
    // Until the Worker gives the role, as when it cannot be reached, the member pages only.
    const role = this.session.role() ?? 'member';
    return NAV_GROUPS.filter((group) => group.roles.includes(role) && group.pages.length);
  });

  protected async logOut(): Promise<void> {
    this.chosen.emit();
    await this.session.logOut();
    await this.router.navigateByUrl('/login');
  }
}
