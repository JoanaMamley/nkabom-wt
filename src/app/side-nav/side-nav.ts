import { Component, computed, inject, output } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Badge } from 'primeng/badge';

import { ConstitutionGate } from '../core/constitution-gate';
import { Membership } from '../core/membership';
import { PendingRegistrations } from '../core/pending-registrations';
import { Session } from '../core/session';
import { accessForRole, memberMayOpen, NAV_GROUPS, type NavPage } from '../pages';
import { ThemeToggle } from '../theme-toggle/theme-toggle';

/**
 * The left sidebar on logged-in pages: the pages the account may open, then the light and dark
 * mode toggle and Log out at the bottom. A member not yet approved sees only the pages they may
 * open (NKB-306), and the rest appear the moment an admin approves them. Admins see how many
 * registrations are waiting beside Registrations (NKB-403).
 */
@Component({
  selector: 'app-side-nav',
  imports: [Badge, RouterLink, RouterLinkActive, ThemeToggle],
  templateUrl: './side-nav.html',
  styleUrl: './side-nav.scss',
})
export class SideNav {
  private readonly session = inject(Session);
  private readonly membership = inject(Membership);
  private readonly gate = inject(ConstitutionGate);
  private readonly pendingRegistrations = inject(PendingRegistrations);
  private readonly router = inject(Router);

  /** When a link or Log out is chosen, so the menu on a phone can close. */
  readonly chosen = output<void>();

  protected readonly groups = computed(() => {
    // Until the Worker gives the role, as when it cannot be reached, the member pages only.
    const role = this.session.role() ?? 'member';
    const access = accessForRole(role, this.membership.access(), this.gate.mustAccept() !== null);
    return NAV_GROUPS.filter((group) => group.roles.includes(role))
      .map((group) => ({
        ...group,
        pages: group.pages.filter((page) => memberMayOpen(access, page.link)),
      }))
      .filter((group) => group.pages.length);
  });

  /** The count for a page's badge, or null for none (as for no count, or a count of 0). */
  protected badge(page: NavPage): number | null {
    const count = page.badge === 'pendingRegistrations' ? this.pendingRegistrations.count() : null;
    return count ? count : null;
  }

  protected async logOut(): Promise<void> {
    this.chosen.emit();
    await this.session.logOut();
    await this.router.navigateByUrl('/login');
  }
}
