import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Accounts } from '../core/accounts';
import { PRIVACY_CONTACT } from '../privacy/privacy-contact';
import { numbered } from '../section-menu/section-menu';
import { TERMS_SECTIONS, TermsPage } from './terms-page';

describe('TermsPage', () => {
  async function render(contact: string | null): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [TermsPage],
      providers: [
        provideRouter([]),
        { provide: PRIVACY_CONTACT, useValue: contact },
        { provide: Accounts, useValue: { currentUser: async () => null } },
      ],
    });
    const fixture = TestBed.createComponent(TermsPage);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  /** The page at an address, as the router opens it. */
  async function open(url: string): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'terms', component: TermsPage }]),
        { provide: PRIVACY_CONTACT, useValue: null },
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
    const page = await open('/terms');

    await vi.waitFor(() =>
      expect(page.querySelector('app-back-to-login a')?.getAttribute('href')).toBe('/login'),
    );
  });

  describe('the menu of sections (NKB-214)', () => {
    it('lists every section, in order, matching their headings', async () => {
      const page = await open('/terms');

      const items = [...page.querySelectorAll('p-menu [role="menuitem"]')].map((item) =>
        item.textContent?.trim(),
      );
      expect(items).toEqual(TERMS_SECTIONS.map(({ title }, i) => numbered(i, title)));
      TERMS_SECTIONS.forEach(({ id, title }, i) => {
        expect(page.querySelector(`#${id}-title`)?.textContent?.trim()).toBe(numbered(i, title));
      });
      expect([...page.querySelectorAll('section')].map((section) => section.id)).toEqual(
        TERMS_SECTIONS.map(({ id }) => id),
      );
    });

    it('shows only the first section at first', async () => {
      expect(shown(await open('/terms'))).toEqual(['who-runs']);
    });

    it('shows the section in the address', async () => {
      const page = await open('/terms#ending');

      expect(shown(page)).toEqual(['ending']);
      expect(page.querySelector('.current-section')?.textContent?.trim()).toBe(
        '6. Ending an account',
      );
    });

    it('shows a section when it is chosen', async () => {
      const page = await open('/terms');

      page.querySelector<HTMLAnchorElement>('p-menu a[href="/terms#free"]')!.click();

      await vi.waitFor(() => expect(shown(page)).toEqual(['free']));
    });
  });

  function section(page: HTMLElement, id: string): string {
    return page.querySelector(`section#${id}`)?.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  it('covers what NKB-212 asks of the terms', async () => {
    const page = await render('privacy@example.com');

    expect(section(page, 'who-runs')).toContain('WomenTrust Graduate Association');
    expect(section(page, 'who-can-join')).toContain('WomenTrust alumnae');
    expect(section(page, 'who-can-join')).toContain('one account');
    expect(section(page, 'using')).toContain('respect');
    expect(section(page, 'constitution')).toContain('constitution');
    expect(section(page, 'ending')).toContain('suspend or remove');
    expect(section(page, 'free')).toContain('free');
    expect(section(page, 'contact')).toContain('privacy@example.com');
  });

  it('links to the privacy notice, and to its rights section for deletion', async () => {
    const page = await render(null);

    const links = [...page.querySelectorAll<HTMLAnchorElement>('a[href^="/privacy"]')].map((link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual(['/privacy', '/privacy#rights']);
  });

  it('links the contact address as an email', async () => {
    const page = await render('privacy@example.com');

    expect(page.querySelector('#contact a')?.getAttribute('href')).toBe(
      'mailto:privacy@example.com',
    );
  });

  it('points to the executives in a build with no contact address', async () => {
    const page = await render(null);

    expect(section(page, 'contact')).toContain('contact any of the executives');
  });
});
