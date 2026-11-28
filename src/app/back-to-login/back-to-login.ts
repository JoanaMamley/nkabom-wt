import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonDirective, ButtonIcon, ButtonLabel } from 'primeng/button';

import { Accounts } from '../core/accounts';

/**
 * "Back to log in", for the public pages someone logged out reads on their way to logging in or
 * signing up: the privacy notice and the terms (NKB-214). A PrimeNG button, as a link. Someone
 * logged in has the sidebar instead, so it shows only once Firebase has said no one is.
 */
@Component({
  selector: 'app-back-to-login',
  imports: [RouterLink, ButtonDirective, ButtonIcon, ButtonLabel],
  template: `
    @if (signedOut()) {
      <a pButton routerLink="/login" [outlined]="true">
        <i pButtonIcon class="pi pi-arrow-left" aria-hidden="true"></i>
        <span pButtonLabel>Back to log in</span>
      </a>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    a {
      margin-top: 1rem;
      text-decoration: none;
    }
  `,
})
export class BackToLogin implements OnInit {
  private readonly accounts = inject(Accounts);

  /** True once it is known that no one is logged in (an unconfirmed account counts as no one). */
  protected readonly signedOut = signal(false);

  async ngOnInit(): Promise<void> {
    const user = await this.accounts.currentUser();
    this.signedOut.set(!user?.emailVerified);
  }
}
