import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Accounts } from '../core/accounts';
import { PRIVACY_CONTACT } from './privacy-contact';
import { numbered } from '../section-menu/section-menu';
import { PRIVACY_SECTIONS, PrivacyPage } from './privacy-page';

describe('PrivacyPage', () => {
  async function render(contact: string | null, url = '/privacy'): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'privacy', component: PrivacyPage }]),
        { provide: PRIVACY_CONTACT, useValue: contact },
        { provide: Accounts, useValue: { currentUser: async () => null } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    return harness.routeNativeElement!;
  }

  /** The ids of the sections on show. */
  function shown(page: HTMLElement): string[] {
    return [...page.querySelectorAll<HTMLElement>('section')]
      .filter((section) => !section.hidden)
      .map((section) => section.id);
  }

  it('offers someone logged out a way back to log in (NKB-214)', async () => {
    const page = await render(null);

    await vi.waitFor(() =>
      expect(page.querySelector('app-back-to-login a')?.getAttribute('href')).toBe('/login'),
    );
  });

  describe('the menu of sections (NKB-214)', () => {
    it('lists every section, numbered in order', async () => {
      const page = await render(null);

      const items = [...page.querySelectorAll('p-menu [role="menuitem"]')].map((item) =>
        item.textContent?.trim(),
      );
      expect(items).toEqual(PRIVACY_SECTIONS.map(({ title }, i) => numbered(i, title)));
      expect(items[0]).toBe('1. What we collect');
      // Each heading has the same number and title.
      PRIVACY_SECTIONS.forEach(({ id, title }, i) => {
        expect(page.querySelector(`#${id}-title`)?.textContent?.trim()).toBe(numbered(i, title));
      });
    });

    it('shows only the first section at first', async () => {
      const page = await render(null);

      expect(shown(page)).toEqual(['collected']);
      expect(page.querySelector('.current-section')?.textContent?.trim()).toBe(
        '1. What we collect',
      );
    });

    it('shows the section in the address, as the terms link to', async () => {
      const page = await render(null, '/privacy#rights');

      expect(shown(page)).toEqual(['rights']);
      expect(page.querySelector('.current-section')?.textContent?.trim()).toBe('7. Your rights');
    });

    it('shows a section when it is chosen', async () => {
      const page = await render(null);

      page.querySelector<HTMLAnchorElement>('p-menu a[href="/privacy#birthdays"]')!.click();

      await vi.waitFor(() => expect(shown(page)).toEqual(['birthdays']));
    });

    it('shows the first section for an address with no such section', async () => {
      const page = await render(null, '/privacy#nothing');

      expect(shown(page)).toEqual(['collected']);
    });
  });

  function section(page: HTMLElement, id: string): string {
    return page.querySelector(`section#${id}`)?.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  it('covers every point in FR-1.14', async () => {
    const page = await render('privacy@example.com');

    // What is collected
    for (const item of ['name', 'date of birth', 'occupation', 'graduat', 'photo']) {
      expect(section(page, 'collected')).toContain(item);
    }
    // Why
    expect(section(page, 'why')).toContain('alumna');
    // Who sees what: admins the full record, members the directory profile
    expect(section(page, 'who-sees')).toContain('full record');
    expect(section(page, 'who-sees')).toContain('directory profile');
    // Birthdays in a calendar only the admins can see, day and month only
    expect(section(page, 'birthdays')).toContain('shared only with the executives');
    expect(section(page, 'birthdays')).toContain('day and month only');
    // How long data is kept
    expect(section(page, 'how-long')).toContain('30 days');
    // Rights to access, correct and delete
    for (const right of ['See your data', 'Correct it', 'Delete it']) {
      expect(section(page, 'rights')).toContain(right);
    }
    // Who to contact
    expect(section(page, 'contact')).toContain('privacy@example.com');
  });

  it('says the data may be stored outside Ghana', async () => {
    const page = await render(null);

    expect(section(page, 'where')).toContain('outside Ghana');
  });

  it('links the contact address as an email', async () => {
    const page = await render('privacy@example.com');

    const link = page.querySelector<HTMLAnchorElement>('#contact a');
    expect(link?.getAttribute('href')).toBe('mailto:privacy@example.com');
  });

  it('points to the executives in a build with no contact address', async () => {
    const page = await render(null);

    expect(page.querySelector('#contact a')).toBeNull();
    expect(section(page, 'contact')).toContain('contact any of the executives');
  });
});
