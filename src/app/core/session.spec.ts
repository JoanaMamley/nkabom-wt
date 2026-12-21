import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { Accounts } from './accounts';
import { Api, ApiError } from './api';
import { ConstitutionGate } from './constitution-gate';
import { Membership } from './membership';
import { PendingRegistrations } from './pending-registrations';
import { CHECK_MS, heartbeatMs, type Me, Session, SESSION_EXPIRED } from './session';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** For the tests that step through weeks of fake time, slow when the whole suite runs at once. */
const LONG_TEST_MS = 20_000;

// The limits the Worker gives (worker/src/sessions.ts).
const MEMBER: Me = {
  uid: 'ama',
  role: 'member',
  session: { idleSeconds: 30 * 86400, expiresAt: null },
};
function admin(): Me {
  return {
    uid: 'efua',
    role: 'admin',
    session: { idleSeconds: 30 * 60, expiresAt: Date.now() + 12 * 60 * MINUTE },
  };
}

describe('Session', () => {
  // A member approved unless a test says otherwise (NKB-306).
  // Forgets the account at logout (NKB-703).
  const constitutionGate = { reset: vi.fn() };
  const membership = {
    profile: signal<unknown>(undefined),
    access: signal<string | null>('all'),
    watch: vi.fn(async () => undefined),
    reset: vi.fn(),
  };
  const pendingRegistrations = { watch: vi.fn(async () => undefined), reset: vi.fn() };
  const accounts = { currentUser: vi.fn(), signOut: vi.fn() };
  const api: { get: ReturnType<typeof vi.fn>; onUnauthorized?: () => void } = { get: vi.fn() };
  let navigate: ReturnType<typeof vi.spyOn>;
  let session: Session;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-11-24T09:00:00Z') });
    localStorage.clear();
    accounts.currentUser.mockReset().mockResolvedValue({ uid: 'ama', emailVerified: true });
    accounts.signOut.mockReset().mockResolvedValue(undefined);
    api.get.mockReset().mockResolvedValue(MEMBER);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Accounts, useValue: accounts },
        { provide: Api, useValue: api },
        { provide: Membership, useValue: membership },
        { provide: ConstitutionGate, useValue: constitutionGate },
        { provide: PendingRegistrations, useValue: pendingRegistrations },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    session = TestBed.inject(Session);
  });

  afterEach(async () => {
    await session.logOut();
    vi.useRealTimers();
  });

  /** Lets time pass with no one using the app. */
  async function idle(ms: number) {
    await vi.advanceTimersByTimeAsync(ms);
  }

  /** Lets time pass with a tap every few minutes. */
  async function active(ms: number) {
    for (let passed = 0; passed < ms; passed += 2 * MINUTE) {
      await idle(2 * MINUTE);
      document.dispatchEvent(new Event('pointerdown'));
    }
    await vi.runOnlyPendingTimersAsync();
  }

  function expectLoggedOut() {
    expect(accounts.signOut).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/login');
    expect(session.expiredMessage()).toBe(SESSION_EXPIRED);
  }

  it('watches a member’s profile from sign-in, and forgets it at logout (NKB-306)', async () => {
    membership.watch.mockClear();
    membership.reset.mockClear();
    await session.start();
    expect(membership.watch).toHaveBeenCalledWith(MEMBER.uid);

    await session.logOut();
    expect(membership.reset).toHaveBeenCalled();
  });

  it('forgets which constitution version the account must accept at logout (NKB-703)', async () => {
    await session.start();
    constitutionGate.reset.mockClear();

    await session.logOut();
    expect(constitutionGate.reset).toHaveBeenCalled();
  });

  it('watches nothing for an admin, who has no profile', async () => {
    membership.watch.mockClear();
    api.get.mockResolvedValue(admin());
    await session.start();

    expect(membership.watch).not.toHaveBeenCalled();
    expect(membership.reset).toHaveBeenCalled();
  });

  it('watches the registrations waiting for an admin, and stops at logout (NKB-403)', async () => {
    pendingRegistrations.watch.mockClear();
    pendingRegistrations.reset.mockClear();
    api.get.mockResolvedValue(admin());
    await session.start();
    expect(pendingRegistrations.watch).toHaveBeenCalled();

    await session.logOut();
    expect(pendingRegistrations.reset).toHaveBeenCalled();
  });

  it('never watches the registrations waiting for a member', async () => {
    pendingRegistrations.watch.mockClear();
    await session.start();

    expect(pendingRegistrations.watch).not.toHaveBeenCalled();
  });

  it(
    'ends an idle admin session sooner than an idle member session (FR-1.10)',
    async () => {
      api.get.mockResolvedValue(admin());
      await session.start();
      await idle(31 * MINUTE);
      expectLoggedOut();

      accounts.signOut.mockClear();
      api.get.mockResolvedValue(MEMBER);
      await session.start();
      await idle(31 * MINUTE);
      expect(accounts.signOut).not.toHaveBeenCalled();
      await idle(30 * DAY);
      expectLoggedOut();
    },
    LONG_TEST_MS,
  );

  it(
    'keeps an active admin logged in, telling the Worker, until 12 hours after login',
    async () => {
      api.get.mockResolvedValue(admin());
      await session.start();

      await active(11 * 60 * MINUTE);
      expect(accounts.signOut).not.toHaveBeenCalled();
      // At most one call to the Worker per heartbeat while in use.
      const calls = api.get.mock.calls.length;
      expect(calls).toBeGreaterThan(100);
      expect(calls).toBeLessThanOrEqual((11 * 60 * MINUTE) / heartbeatMs(admin().session) + 2);

      await active(60 * MINUTE + CHECK_MS);
      expectLoggedOut();
    },
    LONG_TEST_MS,
  );

  it('logs out when the Worker says the session has expired', async () => {
    await session.start();
    api.get.mockRejectedValue(new ApiError(401, SESSION_EXPIRED));

    await active(heartbeatMs(MEMBER.session) + MINUTE);

    expectLoggedOut();
  });

  it('keeps going offline, and expires by its own clock', async () => {
    api.get.mockResolvedValue(admin());
    await session.start();
    api.get.mockRejectedValue(new ApiError(0, 'Nkabom could not be reached.'));

    await active(20 * MINUTE);
    expect(accounts.signOut).not.toHaveBeenCalled();
    await idle(31 * MINUTE);
    expectLoggedOut();
  });

  describe('when the app opens with a saved sign-in', () => {
    it('logs out at once if the session expired while the app was closed', async () => {
      api.get.mockResolvedValue(admin());
      await session.start();
      // The app closes, and opens 40 minutes later.
      TestBed.resetTestingModule();
      vi.setSystemTime(Date.now() + 40 * MINUTE);
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: Accounts, useValue: accounts },
          { provide: Api, useValue: api },
          { provide: Membership, useValue: membership },
          { provide: ConstitutionGate, useValue: constitutionGate },
          { provide: ConstitutionGate, useValue: constitutionGate },
          { provide: PendingRegistrations, useValue: pendingRegistrations },
          { provide: PendingRegistrations, useValue: pendingRegistrations },
        ],
      });
      navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      session = TestBed.inject(Session);
      accounts.currentUser.mockResolvedValue({ uid: 'efua', emailVerified: true });
      api.get.mockClear();

      await session.resume();

      expectLoggedOut();
      expect(api.get).not.toHaveBeenCalled();
    });

    it('tells the Worker and carries on otherwise', async () => {
      await session.resume();

      expect(api.get).toHaveBeenCalledWith('/v1/me');
      expect(accounts.signOut).not.toHaveBeenCalled();
    });

    it('does nothing when no one is logged in', async () => {
      accounts.currentUser.mockResolvedValue(null);

      await session.resume();
      await idle(60 * DAY);

      expect(api.get).not.toHaveBeenCalled();
      expect(accounts.signOut).not.toHaveBeenCalled();
    });
  });

  it('logs out when any other Worker call finds the session expired', async () => {
    await session.start();

    api.onUnauthorized!();
    await vi.advanceTimersByTimeAsync(0);

    expectLoggedOut();
  });

  it('keeps watching, and tries again, when logging out fails', async () => {
    api.get.mockResolvedValue(admin());
    await session.start();
    accounts.signOut.mockRejectedValueOnce(new Error('IndexedDB failed'));

    // The first check after 30 idle minutes.
    await idle(30 * MINUTE + CHECK_MS);
    expect(accounts.signOut).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(session.expiredMessage()).toBeNull();

    await idle(CHECK_MS);
    expectLoggedOut();
  });

  it('keeps each account’s record apart, as tabs can be logged in to different ones', async () => {
    api.get.mockResolvedValue(admin());
    await session.start();

    expect(Object.keys(localStorage)).toEqual(['nkabom.session.efua']);
  });

  it('picks up again after a logout and login in another tab', async () => {
    await session.start();
    const record = localStorage.getItem('nkabom.session.ama')!;
    localStorage.removeItem('nkabom.session.ama');
    await idle(10 * MINUTE);
    localStorage.setItem(
      'nkabom.session.ama',
      record.replace(/"lastActivity":\d+/, `"lastActivity":${Date.now()}`),
    );
    api.get.mockClear();

    await active(10 * MINUTE);

    expect(api.get).toHaveBeenCalled();
    expect(accounts.signOut).not.toHaveBeenCalled();
  });

  it('keeps the role the Worker gives, until logging out (NKB-214)', async () => {
    expect(session.role()).toBeNull();
    expect(session.signedIn()).toBe(false);
    api.get.mockResolvedValue(admin());

    await session.start();
    expect(session.role()).toBe('admin');
    expect(session.signedIn()).toBe(true);

    await session.logOut();
    expect(session.role()).toBeNull();
    expect(session.signedIn()).toBe(false);
  });

  it('has the role for every caller once the app has opened, however many ask at once', async () => {
    let answer!: (me: Me) => void;
    api.get.mockReturnValue(new Promise<Me>((resolve) => (answer = resolve)));

    const first = session.resume();
    await vi.advanceTimersByTimeAsync(0); // It is watching now, waiting for the Worker.
    // As requireRole does on a page opened by its address: the role must be there when it resumes.
    const roleSeen = session.resume().then(() => session.role());
    await vi.advanceTimersByTimeAsync(0);
    answer({ ...MEMBER, role: 'primaryAdmin' });
    await first;

    expect(await roleSeen).toBe('primaryAdmin');
  });

  it('knows someone is logged in even when the Worker cannot be reached', async () => {
    api.get.mockRejectedValue(new ApiError(0, 'Nkabom could not be reached.'));

    await session.resume();

    expect(session.signedIn()).toBe(true);
    expect(session.role()).toBeNull();
  });

  it('picks up the role when the app opens with a saved sign-in', async () => {
    await session.resume();

    expect(session.role()).toBe('member');
  });

  it('stops watching after logging out', async () => {
    await session.start();
    await session.logOut();
    accounts.signOut.mockClear();
    api.get.mockClear();

    await active(10 * MINUTE);
    await idle(31 * DAY);

    expect(api.get).not.toHaveBeenCalled();
    expect(accounts.signOut).not.toHaveBeenCalled();
  });
});
