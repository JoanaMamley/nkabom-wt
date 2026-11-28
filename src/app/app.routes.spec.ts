import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router } from '@angular/router';

import { routes } from './app.routes';
import { Accounts } from './core/accounts';
import { defaultDeny } from './core/guards';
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
  let user: { emailVerified: boolean } | null;
  const role = signal<string | null>('member');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: Accounts, useValue: { currentUser: async () => user } },
        { provide: Session, useValue: { resume: vi.fn(), role } },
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
