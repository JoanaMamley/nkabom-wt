import { Component, inject } from '@angular/core';

import { BackToLogin } from '../back-to-login/back-to-login';
import { type PageSection, SectionMenu, shownSection } from '../section-menu/section-menu';
import { PRIVACY_CONTACT } from './privacy-contact';

/** The notice's sections, in order: their ids (in the template and the address) and titles. */
export const PRIVACY_SECTIONS: readonly PageSection[] = [
  { id: 'collected', title: 'What we collect' },
  { id: 'why', title: 'Why we collect it' },
  { id: 'who-sees', title: 'Who can see what' },
  { id: 'birthdays', title: 'Birthdays' },
  { id: 'where', title: 'Where your data is kept' },
  { id: 'how-long', title: 'How long we keep it' },
  { id: 'rights', title: 'Your rights' },
  { id: 'contact', title: 'Who to contact' },
];

/**
 * The privacy notice (NKB-201, FR-1.13 to FR-1.15). One of the four pages anyone can see without
 * logging in (FR-1.12). Each section answers one point of FR-1.14; change the text with the
 * requirements, and keep the retention section in step with NKB-707.
 *
 * A menu of the sections shows one at a time (NKB-214): the one in the address, such as
 * /privacy#rights (linked from the terms), or else the first.
 */
@Component({
  selector: 'app-privacy-page',
  imports: [BackToLogin, SectionMenu],
  templateUrl: './privacy-page.html',
  styleUrl: './privacy-page.scss',
})
export class PrivacyPage {
  protected readonly contact = inject(PRIVACY_CONTACT);
  protected readonly sections = PRIVACY_SECTIONS;
  /** The id of the section on show. */
  protected readonly shown = shownSection(PRIVACY_SECTIONS);
}
