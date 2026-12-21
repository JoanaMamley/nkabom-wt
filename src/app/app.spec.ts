import { ViewportScroller } from '@angular/common';
import { ApplicationRef, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { App } from './app';
import { routes } from './app.routes';
import { Accounts } from './core/accounts';
import { AppUpdates } from './core/app-updates';
import { ConstitutionGate } from './core/constitution-gate';
import { Membership, type MemberAccess } from './core/membership';
import { PendingRegistrations } from './core/pending-registrations';
import { Connectivity } from './core/connectivity';
import { FIREBASE_AUTH } from './core/firebase';
import { PageScroller } from './core/page-scroller';
import { Session } from './core/session';
import { Theme } from './core/theme';

describe('App', () => {
  const online = signal(true);
  const updates = { ready: signal(false), reload: vi.fn() };

  beforeEach(async () => {
    online.set(true);
    updates.ready.set(false);
    updates.reload.mockReset();

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        provideServiceWorker('sw.js', { enabled: false }),
        { provide: ViewportScroller, useClass: PageScroller },
        { provide: Connectivity, useValue: { online } },
        { provide: AppUpdates, useValue: updates },
        { provide: Theme, useValue: { mode: signal('light'), toggle: vi.fn() } },
        // Signed out.
        {
          provide: Accounts,
          useValue: { currentUser: async () => null, googleRedirectResult: async () => null },
        },
        { provide: FIREBASE_AUTH, useValue: { currentUser: null } },
        {
          provide: PendingRegistrations,
          useValue: { count: signal(null), watch: vi.fn(), reset: vi.fn() },
        },
        {
          provide: Membership,
          useValue: {
            profile: signal(undefined),
            access: signal('all'),
            watch: vi.fn(),
            reset: vi.fn(),
          },
        },
        {
          provide: ConstitutionGate,
          useValue: { mustAccept: signal(null), ensure: vi.fn(), reset: vi.fn() },
        },
      ],
    }).compileComponents();
  });

  async function render(url = '/'): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('opens on the login page', async () => {
    const compiled = await render();

    expect(TestBed.inject(Router).url).toBe('/login');
    expect(compiled.querySelector('main h1')?.textContent).toContain('Log in');
  });

  it('sends a mistyped or old address to the login page', async () => {
    const compiled = await render('/logn');

    expect(TestBed.inject(Router).url).toBe('/login');
    expect(compiled.querySelector('main h1')?.textContent).toContain('Log in');
  });

  it('gives the login page the whole screen, with its own toggle, privacy and terms links', async () => {
    const compiled = await render('/login');

    expect(compiled.querySelector('header')).toBeNull();
    expect(compiled.querySelector('footer')).toBeNull();
    expect(
      compiled.querySelector('app-auth-layout app-theme-toggle input[role="switch"]'),
    ).not.toBeNull();
    expect(compiled.querySelector('app-auth-layout a[href="/privacy"]')?.textContent).toContain(
      'Privacy notice',
    );
    expect(compiled.querySelector('app-auth-layout a[href="/terms"]')?.textContent).toContain(
      'Terms of service',
    );
  });

  it('shows no header before the first page is chosen, so login does not flash it', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('header')).toBeNull();
  });

  it('shows the WomensTrust Alumni Association logo beside the login form', async () => {
    const compiled = await render('/login');

    const logo = compiled.querySelector<HTMLImageElement>('app-auth-layout img.logo');
    expect(logo?.getAttribute('src')).toBe('images/logo.svg');
    expect(logo?.alt).toBe('WomensTrust Alumni Association');
  });

  it("puts the logo's symbol beside the name at the left of the header (NKB-214)", async () => {
    const compiled = await render('/privacy');

    const brand = compiled.querySelector('header .brand');
    expect(brand?.textContent?.trim().replace(/\s+/g, ' ')).toBe('Nkabom WomensTrust');
    expect(brand?.querySelector('img')?.getAttribute('src')).toBe('icons/mark.svg');
    expect(compiled.querySelector('header')?.firstElementChild).toBe(brand);
  });

  describe('the sidebar of pages (NKB-214)', () => {
    it('is not shown to someone logged out', async () => {
      const compiled = await render('/privacy');

      expect(compiled.querySelector('app-side-nav')).toBeNull();
      expect(compiled.querySelector('.menu-button')).toBeNull();
    });

    it('is shown once logged in, with a button that opens and closes it on a phone', async () => {
      TestBed.inject(Session).signedIn.set(true);
      const compiled = await render('/privacy');
      const button = compiled.querySelector<HTMLButtonElement>('.menu-button')!;
      const settle = () => TestBed.inject(ApplicationRef).whenStable();

      expect(compiled.querySelector('aside#side-nav app-side-nav a[href="/home"]')).not.toBeNull();
      expect(button.getAttribute('aria-controls')).toBe('side-nav');
      expect(button.getAttribute('aria-expanded')).toBe('false');

      button.click();
      await settle();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(compiled.querySelector('aside')?.classList).toContain('open');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(button);

      button.click();
      await settle();
      compiled.querySelector<HTMLElement>('.backdrop')!.click();
      await settle();
      expect(compiled.querySelector('aside')?.classList).not.toContain('open');
    });

    it('keeps the theme toggle in the header for someone logged out', async () => {
      const compiled = await render('/privacy');

      expect(compiled.querySelector('header app-theme-toggle')).not.toBeNull();
    });

    it('moves the theme toggle from the header to the sidebar once logged in', async () => {
      TestBed.inject(Session).signedIn.set(true);
      const compiled = await render('/privacy');

      expect(compiled.querySelector('header app-theme-toggle')).toBeNull();
      expect(compiled.querySelector('app-side-nav app-theme-toggle')).not.toBeNull();
    });

    it('shows once logged in, before the Worker gives the role or if it cannot be reached', async () => {
      TestBed.inject(Session).signedIn.set(true);
      const compiled = await render('/privacy');

      expect(TestBed.inject(Session).role()).toBeNull();
      expect(compiled.querySelector('app-side-nav a[href="/home"]')).not.toBeNull();
      expect(compiled.querySelector('app-side-nav .log-out')).not.toBeNull();
    });

    it('is not on the full-screen pages', async () => {
      TestBed.inject(Session).signedIn.set(true);
      const compiled = await render('/login');

      expect(compiled.querySelector('app-side-nav')).toBeNull();
    });
  });

  it('links to the privacy notice (FR-1.13) and the terms from the footer', async () => {
    const compiled = await render('/privacy');

    const links = [...compiled.querySelectorAll<HTMLAnchorElement>('footer a')].map((link) => [
      link.textContent?.trim(),
      link.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Privacy notice', '/privacy'],
      ['Terms of service', '/terms'],
    ]);
  });

  describe('the constitution in the footer (FR-6.1, NKB-701)', () => {
    const footerLink = (compiled: HTMLElement) =>
      compiled.querySelector<HTMLAnchorElement>('footer a[href="/constitution"]');
    // The stand-in Membership above, whose access is a writable signal.
    const setAccess = (access: MemberAccess) =>
      (TestBed.inject(Membership).access as WritableSignal<MemberAccess | null>).set(access);

    it('is linked once logged in', async () => {
      TestBed.inject(Session).signedIn.set(true);
      const compiled = await render('/privacy');

      expect(footerLink(compiled)?.textContent?.trim()).toBe('Constitution');
    });

    it('is linked for a member waiting for approval, who may read it', async () => {
      TestBed.inject(Session).signedIn.set(true);
      setAccess('waiting');
      const compiled = await render('/privacy');

      expect(footerLink(compiled)).not.toBeNull();
    });

    it('is left out for a member not approved or deactivated, who may not open it', async () => {
      TestBed.inject(Session).signedIn.set(true);
      setAccess('home');
      const compiled = await render('/privacy');

      expect(footerLink(compiled)).toBeNull();
    });

    it('is linked for an admin, who has no member profile', async () => {
      TestBed.inject(Session).signedIn.set(true);
      TestBed.inject(Session).role.set('admin');
      setAccess('home');
      const compiled = await render('/privacy');

      expect(footerLink(compiled)).not.toBeNull();
    });

    it('is left out for someone logged out, as only logged-in accounts may read it', async () => {
      const compiled = await render('/privacy');

      expect(footerLink(compiled)).toBeNull();
    });
  });

  it('says who powers Nkabom in the footer (NKB-214)', async () => {
    const compiled = await render('/privacy');

    expect(compiled.querySelector('footer .powered-by')?.textContent?.trim()).toBe(
      'Powered by the WomensTrust Alumni Association',
    );
  });

  it('scrolls the page between the header and the footer, which stay put (NKB-214)', async () => {
    const compiled = await render('/privacy');

    // The footer comes after the page, outside it, so it never scrolls away.
    const main = compiled.querySelector('main')!;
    expect(main.contains(compiled.querySelector('footer'))).toBe(false);
    expect(TestBed.inject(ViewportScroller)).toBeInstanceOf(PageScroller);
  });

  it('shows the terms of service at /terms', async () => {
    const compiled = await render('/terms');

    expect(compiled.querySelector('main h1')?.textContent).toContain('Terms of service');
  });

  it('shows the privacy notice at /privacy', async () => {
    const compiled = await render('/privacy');

    expect(compiled.querySelector('main h1')?.textContent).toContain('Privacy notice');
  });

  it('shows the theme toggle on every page, offline included', async () => {
    online.set(false);
    const compiled = await render();

    expect(compiled.querySelector('header app-theme-toggle input[role="switch"]')).not.toBeNull();
  });

  it('shows the offline page over the current page while offline', async () => {
    online.set(false);
    const compiled = await render();

    expect(compiled.querySelector('app-offline-page')?.textContent).toContain("You're offline");
    // The page underneath stays in place, hidden, so nothing typed into it is lost.
    expect(compiled.querySelector('main')?.closest('[hidden]')).not.toBeNull();
  });

  it('shows no offline page while online', async () => {
    const compiled = await render();

    expect(compiled.querySelector('app-offline-page')).toBeNull();
    expect(compiled.querySelector('main')?.closest('[hidden]')).toBeNull();
  });

  it('offers a reload once a new version is ready', async () => {
    updates.ready.set(true);
    const compiled = await render();

    expect(compiled.querySelector('[role="status"]')?.textContent).toContain(
      'A new version of Nkabom is ready.',
    );
    compiled.querySelector<HTMLButtonElement>('.update button')?.click();
    expect(updates.reload).toHaveBeenCalled();
  });
});
