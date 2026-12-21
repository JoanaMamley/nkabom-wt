import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  NavigationError,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { filter, map } from 'rxjs';

import { ConfirmSignIn } from './confirm-sign-in/confirm-sign-in';
import { AppUpdates } from './core/app-updates';
import { Connectivity } from './core/connectivity';
import { ConstitutionGate } from './core/constitution-gate';
import { Membership } from './core/membership';
import { Session } from './core/session';
import { OfflinePage } from './offline/offline-page';
import { accessForRole, memberMayOpen } from './pages';
import { SideNav } from './side-nav/side-nav';
import { ThemeToggle } from './theme-toggle/theme-toggle';

@Component({
  selector: 'app-root',
  imports: [ConfirmSignIn, RouterLink, RouterOutlet, OfflinePage, SideNav, ThemeToggle],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '(document:keydown.escape)': 'closeMenu(true)' },
})
export class App {
  protected readonly online = inject(Connectivity).online;
  protected readonly updates = inject(AppUpdates);

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(Session);
  private readonly membership = inject(Membership);
  private readonly gate = inject(ConstitutionGate);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');

  /** Whether the sidebar is open on a phone, where it is a menu over the page (NKB-214). */
  protected readonly menuOpen = signal(false);

  constructor() {
    // A saved sign-in may have expired while the app was closed (NKB-205).
    void this.session.resume();
  }

  /** Closes the menu on a phone, and on Escape gives the focus back to its button. */
  protected closeMenu(fromKeyboard = false): void {
    if (!this.menuOpen()) {
      return;
    }
    this.menuOpen.set(false);
    if (fromKeyboard) {
      this.menuButton()?.nativeElement.focus();
    }
  }

  /** Whether the page brings its own layout (route data fullScreen), so the header and footer hide. */
  protected readonly fullScreen = toSignal(
    this.router.events.pipe(
      // After an error (such as an unknown address) the header comes back too.
      filter((event) => event instanceof NavigationEnd || event instanceof NavigationError),
      map(() => {
        let route = this.route.snapshot;
        while (route.firstChild) {
          route = route.firstChild;
        }
        return route.data['fullScreen'] === true;
      }),
    ),
    // Hidden until the first page is chosen, so the header does not flash on the login page while
    // Firebase restores any saved sign-in.
    { initialValue: true },
  );

  /**
   * The sidebar of pages (NKB-214), on every page with the header for someone logged in, so the
   * privacy notice and terms have it too. It does not wait for the Worker: until the Worker gives
   * the role it lists the member pages, which every account may open.
   */
  protected readonly showNav = computed(
    () => !this.fullScreen() && this.online() && this.session.signedIn(),
  );

  /**
   * The constitution in the footer (FR-6.1, NKB-701), for those who may open it, as in the
   * sidebar: admins and approved or pending members, never someone logged out.
   */
  protected readonly showConstitution = computed(() => {
    if (!this.session.signedIn()) {
      return false;
    }
    const access = accessForRole(
      this.session.role(),
      this.membership.access(),
      this.gate.mustAccept() !== null,
    );
    return memberMayOpen(access, '/constitution');
  });
}
