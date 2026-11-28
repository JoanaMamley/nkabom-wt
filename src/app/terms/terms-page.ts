import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { BackToLogin } from '../back-to-login/back-to-login';
import { PRIVACY_CONTACT } from '../privacy/privacy-contact';
import { type PageSection, SectionMenu, shownSection } from '../section-menu/section-menu';

/** The terms' sections, in order: their ids (in the template and the address) and titles. */
export const TERMS_SECTIONS: readonly PageSection[] = [
  { id: 'who-runs', title: 'Who runs Nkabom' },
  { id: 'who-can-join', title: 'Who can join' },
  { id: 'your-account', title: 'Your account' },
  { id: 'using', title: 'Using Nkabom' },
  { id: 'constitution', title: 'The constitution' },
  { id: 'ending', title: 'Ending an account' },
  { id: 'free', title: 'A free service' },
  { id: 'changes', title: 'Changes to these terms' },
  { id: 'contact', title: 'Who to contact' },
];

/**
 * The terms of service (NKB-212). Public like the privacy notice (FR-1.12), so anyone can read it
 * before signing up, and Google's sign-in screen can link to it. The constitution (NKB-701) is for members only and sets the rules of membership; these
 * terms cover only the use of the site. Its contact is the privacy notice's (PRIVACY_CONTACT), and
 * it shares the notice's styles, so the two read as a pair, with the same menu of sections showing
 * one at a time (NKB-214).
 */
@Component({
  selector: 'app-terms-page',
  imports: [BackToLogin, RouterLink, SectionMenu],
  templateUrl: './terms-page.html',
  styleUrl: '../privacy/privacy-page.scss',
})
export class TermsPage {
  protected readonly contact = inject(PRIVACY_CONTACT);
  protected readonly sections = TERMS_SECTIONS;
  /** The id of the section on show. */
  protected readonly shown = shownSection(TERMS_SECTIONS);
}
