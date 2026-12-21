import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router } from '@angular/router';

import { routes } from './app.routes';
import { Accounts } from './core/accounts';
import { ConstitutionGate } from './core/constitution-gate';
import { defaultDeny } from './core/guards';
import { Membership } from './core/membership';
import { Session } from './core/session';
import { NAV_GROUPS } from './pages';

interface Page {
  url: string;
  /** Whether defaultDeny runs for it, from any route above it. */
  guarded: boolean;
}

/** Every page in the app, however deep it sits. */
function pages(list: Route[], parent = '', guarded = false): Page[] {
  return list.flatMap((route) => {
    const path = [parent, route.path].filter(Boolean).join('/');
    const below = guarded || (route.canActivateChild ?? []).includes(defaultDeny);
    return [
      ...(route.component || route.loadComponent ? [{ url: `/${path}`, guarded }] : []),
      ...pages(route.children ?? [], path, below),
    ];
  });
}

/** What someone logged out can open (FR-1.12). */
const PUBLIC_PAGES = [
  '/check-email',
  '/forgot-password',
  '/login',
  '/privacy',
  '/reset-password',
  '/set-password',
  '/sign-up',
  '/terms',
  '/verify-email',
];

describe('routes (FR-1.12)', () => {
  let user: { uid?: string; emailVerified: boolean } | null;
  const role = signal<string | null>('member');
  // An approved member unless a test says otherwise (NKB-306).
  const access = signal<string | null>('all');
  const watch = vi.fn(async () => undefined);
  // A version to accept (NKB-703), or null for none.
  const mustAccept = signal<{ id: string } | null>(null);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: Accounts, useValue: { currentUser: async () => user } },
        { provide: Session, useValue: { resume: vi.fn(), role } },
        {
          provide: Membership,
          useValue: { access, watch, profile: signal(undefined), reset: vi.fn() },
        },
        {
          provide: ConstitutionGate,
          useValue: { mustAccept, ensure: vi.fn(async () => undefined), reset: vi.fn() },
        },
      ],
    });
  });

  async function reachable(): Promise<string[]> {
    const router = TestBed.inject(Router);
    const reached: string[] = [];
    for (const { url } of pages(routes)) {
      await router.navigateByUrl(url);
      if (router.url === url) {
        reached.push(url);
      }
    }
    return reached.sort();
  }

  it('lets someone logged out open only login, sign-up, the privacy notice and the terms, with their steps', async () => {
    user = null;
    expect(await reachable()).toEqual(PUBLIC_PAGES);
  });

  it('lets a logged-in member open the pages for members', async () => {
    user = { emailVerified: true };
    const reached = await reachable();
    expect(reached).toContain('/home');
    expect(reached).not.toContain('/login');
  });

  it('gives every page in the sidebar an address, keeping admin pages from members (NKB-214)', async () => {
    user = { emailVerified: true };
    const links = NAV_GROUPS.flatMap(({ pages }) => pages.map(({ link }) => link));

    role.set('primaryAdmin');
    expect(await reachable()).toEqual(expect.arrayContaining(links));

    role.set('member');
    const forMembers = await reachable();
    expect(forMembers).toContain('/mentors');
    expect(forMembers).not.toContain('/admin/members');
    // It opens every page twice, slow when the whole suite runs at once.
  }, 20_000);

  describe('a new constitution version to accept (FR-6.9, FR-6.11, NKB-703)', () => {
    beforeEach(() => {
      user = { uid: 'ama', emailVerified: true };
      access.set('all');
      mustAccept.set({ id: 'v2' });
    });
    afterEach(() => mustAccept.set(null));

    it('keeps an approved member to Home, which shows it, even by URL', async () => {
      role.set('member');
      const reached = await reachable();

      expect(reached).toContain('/home');
      expect(reached).not.toContain('/profile');
      expect(reached).not.toContain('/constitution');
      expect(reached).not.toContain('/mentors');
    });

    it('keeps an admin to Home too, as the developer decided (FR-6.11)', async () => {
      role.set('primaryAdmin');
      const reached = await reachable();

      expect(reached).toContain('/home');
      expect(reached).not.toContain('/admin/members');
      expect(reached).not.toContain('/admin/constitution');
      expect(reached).not.toContain('/admins');
    });
  });

  describe('a member not yet approved (FR-2.9, NKB-306)', () => {
    beforeEach(() => {
      user = { uid: 'ama', emailVerified: true };
      role.set('member');
      access.set('all');
      watch.mockReset().mockResolvedValue(undefined);
    });

    /** The pages for members, apart from Home, which is always open. */
    const memberPages = NAV_GROUPS[0].pages.map(({ link }) => link).filter((l) => l !== '/home');

    it('reaches only Home, My profile and the constitution while pending, even by URL', async () => {
      access.set('waiting');
      const reached = await reachable();

      expect(reached.filter((url) => memberPages.includes(url))).toEqual([
        '/constitution',
        '/profile',
      ]);
      expect(reached).toContain('/home');
      expect(reached).not.toContain('/mentors');
      expect(reached).not.toContain('/admin/registrations');
      expect(reached).not.toContain('/admins');
      expect(watch).toHaveBeenCalledWith('ama');
    });

    it('is sent to Home from a closed page', async () => {
      access.set('waiting');
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/mentors');

      expect(router.url).toBe('/home');
    });

    it('reaches only Home once rejected, deactivated or before registering', async () => {
      access.set('home');
      const reached = await reachable();

      expect(reached.filter((url) => memberPages.includes(url))).toEqual([]);
      expect(reached).toContain('/home');
    });

    it('reaches every member page once approved', async () => {
      const reached = await reachable();

      expect(reached).toEqual(expect.arrayContaining(memberPages));
    });

    it('goes to Home, which says why, when the profile cannot be had', async () => {
      watch.mockRejectedValue(new Error('offline'));
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/profile');

      expect(router.url).toBe('/home');
    });

    it('goes to Home when the Worker has not given the role', async () => {
      role.set(null);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/constitution');

      expect(router.url).toBe('/home');
    });

    it('never limits an admin', async () => {
      role.set('admin');
      access.set(null);

      expect(await reachable()).toEqual(expect.arrayContaining(memberPages));
      expect(watch).not.toHaveBeenCalled();
    });
  });

  it('treats an account whose email is not verified as logged out', async () => {
    user = { emailVerified: false };
    expect(await reachable()).toEqual(PUBLIC_PAGES);
  });

  it('sends someone logged out from every other page to the login page', async () => {
    user = null;
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/home');
    expect(router.url).toBe('/login');
  });

  it('puts every page behind the default-deny guard', () => {
    const outside = pages(routes).filter((page) => !page.guarded);
    expect(outside).toEqual([]);
  });
});
