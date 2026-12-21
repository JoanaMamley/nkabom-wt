import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRouteSnapshot, provideRouter, RouterStateSnapshot } from '@angular/router';

import { Accounts } from './accounts';
import { ConstitutionGate } from './constitution-gate';
import { Access, defaultDeny, requireApproved, requireRole } from './guards';
import { Membership } from './membership';
import { Session } from './session';

describe('defaultDeny', () => {
  let user: { emailVerified: boolean } | null;
  const session = { resume: vi.fn() };
  const currentUser = vi.fn(async () => user);

  beforeEach(() => {
    session.resume.mockClear();
    currentUser.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Accounts, useValue: { currentUser } },
        { provide: Session, useValue: session },
      ],
    });
  });

  async function open(access?: Access): Promise<string> {
    const route = { data: access ? { access } : {} } as unknown as ActivatedRouteSnapshot;
    const result = await TestBed.runInInjectionContext(() =>
      defaultDeny(route, {} as RouterStateSnapshot),
    );
    return result === true ? 'allowed' : String(result);
  }

  it('keeps anyone not logged in, or not yet verified, off a page that says nothing', async () => {
    for (const someone of [null, { emailVerified: false }]) {
      user = someone;
      expect(await open()).toBe('/login');
      expect(await open('signedOut')).toBe('allowed');
      expect(await open('public')).toBe('allowed');
    }
    expect(session.resume).not.toHaveBeenCalled();
  });

  it('lets a logged-in member in, and sends them from login and sign-up to their home page', async () => {
    user = { emailVerified: true };
    expect(await open()).toBe('allowed');
    expect(await open('signedOut')).toBe('/home');
    expect(await open('public')).toBe('allowed');
  });

  it('watches the session of whoever reaches a logged-in page, however they came', async () => {
    user = { emailVerified: true };
    await open();
    expect(session.resume).toHaveBeenCalledTimes(1);
  });

  it('opens a public page without looking up the account', async () => {
    user = null;
    await open('public');
    expect(currentUser).not.toHaveBeenCalled();
  });
});

/** A stand-in ConstitutionGate (NKB-703): mustAccept is a version to accept, or null for none. */
function gateStandIn() {
  return {
    mustAccept: signal<{ id: string } | null>(null),
    ensure: vi.fn<(uid: string, role: string) => Promise<void>>(async () => undefined),
    reset: vi.fn(),
  };
}

describe('requireRole (NKB-214)', () => {
  const session = { resume: vi.fn(async () => undefined), role: signal<string | null>(null) };
  let gate: ReturnType<typeof gateStandIn>;

  beforeEach(() => {
    session.resume.mockClear();
    gate = gateStandIn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Session, useValue: session },
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: 'kofi' }) } },
        { provide: ConstitutionGate, useValue: gate },
      ],
    });
  });

  async function open(role: string | null): Promise<string> {
    session.role.set(role);
    const route = {
      data: { roles: ['admin', 'primaryAdmin'] },
    } as unknown as ActivatedRouteSnapshot;
    const result = await TestBed.runInInjectionContext(() =>
      requireRole(route, {} as RouterStateSnapshot),
    );
    return result === true ? 'allowed' : String(result);
  }

  it('lets the roles a page is for in, once the Worker has given the role', async () => {
    expect(await open('admin')).toBe('allowed');
    expect(await open('primaryAdmin')).toBe('allowed');
    expect(session.resume).toHaveBeenCalled();
  });

  it('sends anyone else, or an account whose role is unknown, to their home page', async () => {
    expect(await open('member')).toBe('/home');
    expect(await open(null)).toBe('/home');
  });

  it('sends an admin with a new constitution version to accept to Home (NKB-703)', async () => {
    gate.mustAccept.set({ id: 'v2' });

    expect(await open('admin')).toBe('/home');
    expect(gate.ensure).toHaveBeenCalledWith('kofi', 'admin');
  });

  it('sends an admin to Home, which says so, if the constitution cannot be read', async () => {
    gate.ensure.mockRejectedValue(new Error('offline'));

    expect(await open('admin')).toBe('/home');
  });
});

describe('requireApproved and the constitution (FR-6.9, NKB-703)', () => {
  const session = { resume: vi.fn(async () => undefined), role: signal<string | null>(null) };
  const membership = { watch: vi.fn(async () => undefined), access: signal<string | null>('all') };
  let gate: ReturnType<typeof gateStandIn>;

  beforeEach(() => {
    gate = gateStandIn();
    membership.access.set('all');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Session, useValue: session },
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: 'ama' }) } },
        { provide: Membership, useValue: membership },
        { provide: ConstitutionGate, useValue: gate },
      ],
    });
  });

  async function open(role: string, path = 'mentors'): Promise<string> {
    session.role.set(role);
    const route = { routeConfig: { path } } as unknown as ActivatedRouteSnapshot;
    const result = await TestBed.runInInjectionContext(() =>
      requireApproved(route, {} as RouterStateSnapshot),
    );
    return result === true ? 'allowed' : String(result);
  }

  it('lets a member in who has accepted the current version', async () => {
    expect(await open('member')).toBe('allowed');
    expect(gate.ensure).toHaveBeenCalledWith('ama', 'member');
  });

  it('sends a member with a version to accept to Home, even to a page open while pending', async () => {
    gate.mustAccept.set({ id: 'v2' });

    expect(await open('member')).toBe('/home');
    membership.access.set('waiting');
    expect(await open('member', 'constitution')).toBe('/home');
  });

  it('holds admins to it on the member pages too', async () => {
    gate.mustAccept.set({ id: 'v2' });

    expect(await open('admin')).toBe('/home');
  });

  it('sends a member to Home, which says so, if the constitution cannot be read', async () => {
    gate.ensure.mockRejectedValue(new Error('offline'));

    expect(await open('member')).toBe('/home');
  });
});
