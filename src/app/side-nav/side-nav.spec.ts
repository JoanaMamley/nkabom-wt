import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { Membership } from '../core/membership';
import { Session } from '../core/session';
import { Theme } from '../core/theme';
import { environment } from '../../environments/environment';
import { NAV_GROUPS } from '../pages';
import { SideNav } from './side-nav';

describe('SideNav (NKB-214)', () => {
  const session = { role: signal<string | null>(null), logOut: vi.fn() };
  const access = signal<string | null>('all');
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    session.logOut.mockReset().mockResolvedValue(undefined);
    access.set('all');
    TestBed.configureTestingModule({
      imports: [SideNav],
      providers: [
        provideRouter([]),
        { provide: Session, useValue: session },
        { provide: Membership, useValue: { access } },
        { provide: Theme, useValue: { mode: signal('light'), toggle: vi.fn() } },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  async function render(role: string | null) {
    session.role.set(role);
    const fixture = TestBed.createComponent(SideNav);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const links = [...element.querySelectorAll('nav a')].map((link) => [
      link.textContent?.trim(),
      link.getAttribute('href'),
    ]);
    const headings = [...element.querySelectorAll('h2')].map((h) => h.textContent?.trim());
    return { fixture, element, links, headings };
  }

  /** The links of the groups with these headings, in order. */
  function linksOf(...headings: string[]): string[][] {
    return NAV_GROUPS.filter(({ heading }) => headings.includes(heading)).flatMap(({ pages }) =>
      pages.map(({ label, link }) => [label, link]),
    );
  }

  it('lists only the member pages for a member, with no heading', async () => {
    const { links, headings } = await render('member');

    expect(links).toEqual(linksOf('Member'));
    expect(links.map(([, link]) => link)).toEqual([
      '/home',
      '/profile',
      '/mentors',
      '/mentorships',
      '/constitution',
      '/opportunities',
      '/events',
      '/success-stories',
      '/giving-back',
    ]);
    expect(headings).toEqual([]);
  });

  describe('for a member not yet approved (NKB-306)', () => {
    it('lists Home, My profile and the constitution while pending', async () => {
      access.set('waiting');
      const { links } = await render('member');

      expect(links.map(([, link]) => link)).toEqual(['/home', '/profile', '/constitution']);
    });

    it('lists only Home for a rejected, deactivated or unregistered member', async () => {
      access.set('home');
      const { links } = await render('member');

      expect(links.map(([, link]) => link)).toEqual(['/home']);
    });

    it('lists only Home until the profile is known', async () => {
      access.set(null);
      const { links } = await render('member');

      expect(links.map(([, link]) => link)).toEqual(['/home']);
    });

    it('lists every page the moment the member is approved', async () => {
      access.set('waiting');
      const { fixture, element } = await render('member');
      access.set('all');
      await fixture.whenStable();

      expect(element.querySelectorAll('nav a')).toHaveLength(9);
    });

    it('never limits an admin', async () => {
      access.set(null);
      const { links } = await render('admin');

      expect(links).toEqual(linksOf('Member', 'Admin'));
    });
  });

  it('lists the member and admin pages for an admin, under headings', async () => {
    const { links, headings } = await render('admin');

    expect(links).toEqual(linksOf('Member', 'Admin'));
    expect(links).toContainEqual(['Members', '/admin/members']);
    expect(links).not.toContainEqual(['Admins', '/admins']);
    expect(headings).toEqual(['Member', 'Admin']);
  });

  it('lists every group for a Primary Admin, under headings', async () => {
    const { links, headings } = await render('primaryAdmin');

    expect(links).toEqual(linksOf('Member', 'Admin', 'Primary Admin'));
    expect(links).toContainEqual(['Admins', '/admins']);
    expect(headings).toEqual(['Member', 'Admin', 'Primary Admin']);
  });

  it('lists the testing accounts page for a Primary Admin only, in builds with devTools', async () => {
    expect(environment.devTools).toBe(true); // Tests use the local development build.

    expect((await render('primaryAdmin')).links).toContainEqual([
      'Accounts (testing)',
      '/dev/accounts',
    ]);
    expect((await render('admin')).links).not.toContainEqual([
      'Accounts (testing)',
      '/dev/accounts',
    ]);
  });

  it('gives every page an icon', async () => {
    const { element } = await render('primaryAdmin');

    for (const link of element.querySelectorAll('nav a')) {
      expect(link.querySelector('.pi')?.className).toMatch(/pi-[a-z-]+/);
    }
  });

  it('lists the member pages while the role is unknown, as when the Worker cannot be reached', async () => {
    const { links } = await render(null);

    expect(links).toEqual(linksOf('Member'));
  });

  it('has the light and dark mode toggle at the bottom, just above Log out', async () => {
    const { element } = await render('member');

    const bottom = element.querySelector('.bottom')!;
    expect(bottom.firstElementChild?.tagName).toBe('APP-THEME-TOGGLE');
    expect(bottom.lastElementChild?.textContent?.trim()).toBe('Log out');
  });

  it('logs out and goes to the login page, saying it was chosen', async () => {
    const { fixture, element } = await render('member');
    const chosen = vi.fn();
    fixture.componentInstance.chosen.subscribe(chosen);

    element.querySelector<HTMLButtonElement>('.log-out')!.click();
    await fixture.whenStable();

    expect(chosen).toHaveBeenCalled();
    expect(session.logOut).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/login');
  });
});
