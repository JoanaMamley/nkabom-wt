import { signal } from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AccountDeletion } from '../core/account-deletion';
import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { Constitution } from '../core/constitution';
import { ConstitutionGate } from '../core/constitution-gate';
import { Membership } from '../core/membership';
import { MyProfile } from '../core/profile';
import { Session } from '../core/session';
import { HomePage } from './home-page';

describe('HomePage', () => {
  const api = { get: vi.fn() };
  const profile = { register: vi.fn(), uploadPhoto: vi.fn() };
  /** The member's profile as Membership watches it, which tests change as Firestore would. */
  const membership = { profile: signal<unknown>(undefined), watch: vi.fn() };
  /** A new constitution version to accept (NKB-703), or null for none. */
  const gate = {
    mustAccept: signal<{ id: string } | null>(null),
    ensure: vi.fn(async () => undefined),
  };
  let fixture: ComponentFixture<HomePage>;

  /** The profile Membership has once its watch answers. */
  function profileIs(value: unknown) {
    membership.watch.mockImplementation(async () => {
      membership.profile.set(value);
    });
  }

  beforeEach(async () => {
    api.get.mockReset();
    membership.profile.set(undefined);
    membership.watch.mockReset();
    gate.mustAccept.set(null);
    gate.ensure.mockReset().mockResolvedValue(undefined);
    profileIs({ status: 'active' });
    TestBed.configureTestingModule({
      imports: [HomePage],
      // The tests say when the form's @defer block loads, rather than racing its loading time.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter([]),
        { provide: Api, useValue: api },
        { provide: MyProfile, useValue: profile },
        { provide: Membership, useValue: membership },
        { provide: ConstitutionGate, useValue: gate },
        { provide: AccountDeletion, useValue: { requestedAt: async () => null } },
        { provide: Constitution, useValue: { loadIndex: async () => null } },
        {
          provide: Accounts,
          useValue: { currentUser: async () => ({ email: 'efua@example.com' }) },
        },
        { provide: Session, useValue: { logOut: vi.fn() } },
      ],
    });
    // The registration form is in a @defer block, which loads it separately.
    await TestBed.compileComponents();
  });

  async function render(): Promise<HTMLElement> {
    fixture = TestBed.createComponent(HomePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const heading = () => (fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent;

  it('offers a Primary Admin the page to manage admins (FR-1.6, FR-1.7)', async () => {
    api.get.mockResolvedValue({ uid: 'efua', role: 'primaryAdmin' });
    const page = await render();

    expect(page.querySelector('a[href="/admins"]')?.textContent).toContain('Manage admins');
  });

  it('offers it to no one else', async () => {
    for (const result of [{ role: 'admin' }, { uid: 'ama', role: 'member' }]) {
      api.get.mockResolvedValue(result);
      expect((await render()).querySelector('a[href="/admins"]')).toBeNull();
    }
  });

  it('gives a member with no profile the registration form (FR-2.1, NKB-301)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profileIs(null);
    const page = await render();

    expect(membership.watch).toHaveBeenCalledWith('ama');
    expect(heading()).toContain('Complete your registration');
    const [form] = await fixture.getDeferBlocks();
    await form.render(DeferBlockState.Complete);
    expect(page.querySelector('app-profile-form form')).not.toBeNull();
  });

  it('greets an approved member by name, with a link to their details (NKB-304)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profileIs({ status: 'active', firstNames: 'Ama Serwaa' });
    const page = await render();

    expect(heading()).toContain('Welcome, Ama Serwaa');
    expect(page.querySelector('a[href="/profile"]')).not.toBeNull();
    expect(page.textContent).not.toContain('has been approved');
  });

  describe('a new constitution version to accept (FR-6.9, FR-6.11, NKB-703)', () => {
    beforeEach(() => gate.mustAccept.set({ id: 'v2' }));

    it('shows an approved member only the new version and the accept button', async () => {
      api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
      const page = await render();

      expect(gate.ensure).toHaveBeenCalledWith('ama', 'member');
      expect(page.querySelector('app-constitution-acceptance')).toBeNull();
      const [acceptance] = await fixture.getDeferBlocks();
      await acceptance.render(DeferBlockState.Complete);
      expect(page.querySelector('app-constitution-acceptance')).not.toBeNull();
      expect(page.querySelector('a[href="/profile"]')).toBeNull();
      // A member may still leave rather than accept it (NKB-309).
      expect(page.querySelector('.delete-account-placeholder, app-delete-account')).not.toBeNull();
    });

    it('shows it to a member still waiting for approval, instead of the waiting page', async () => {
      api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
      profileIs({ status: 'pending' });
      const page = await render();

      expect(page.textContent).not.toContain('waiting for an admin to approve it');
      expect(page.querySelector('a[href="/constitution"]')).toBeNull();
    });

    it('shows it to an admin too, without offering to delete the account', async () => {
      api.get.mockResolvedValue({ uid: 'efua', role: 'primaryAdmin' });
      const page = await render();

      expect(gate.ensure).toHaveBeenCalledWith('efua', 'primaryAdmin');
      expect(page.querySelector('a[href="/admins"]')).toBeNull();
      expect(page.querySelector('.delete-account-placeholder, app-delete-account')).toBeNull();
    });

    it('moves on to the usual page once it is accepted', async () => {
      api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
      profileIs({ status: 'active', firstNames: 'Ama' });
      await render();
      gate.mustAccept.set(null);
      await fixture.whenStable();

      expect(heading()).toContain('Welcome, Ama');
    });

    it('says so, with Try again, if it cannot tell', async () => {
      api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
      gate.ensure.mockRejectedValue(new Error('offline'));
      const page = await render();

      expect(page.querySelector('[role="alert"]')).not.toBeNull();
    });
  });

  describe('the waiting page (FR-2.9, NKB-306)', () => {
    beforeEach(() => {
      api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
      profileIs({ status: 'pending', firstNames: 'Ama' });
    });

    it('tells a pending member their registration awaits approval, with what they can open', async () => {
      const page = await render();

      expect(page.textContent).toContain('waiting for an admin to approve it');
      expect(page.querySelector('a[href="/profile"]')).not.toBeNull();
      expect(page.querySelector('a[href="/constitution"]')).not.toBeNull();
      expect(page.querySelector('app-profile-form')).toBeNull();
    });

    it('shows the approval as soon as an admin gives it (NKB-307)', async () => {
      await render();
      membership.profile.set({ status: 'active', firstNames: 'Ama Serwaa' });
      await fixture.whenStable();

      expect(heading()).toContain('Welcome, Ama Serwaa');
      expect(fixture.nativeElement.textContent).toContain('Your registration has been approved.');
    });

    it('shows a rejection as soon as an admin gives it', async () => {
      await render();
      membership.profile.set({ status: 'rejected', firstNames: 'Ama' });
      await fixture.whenStable();

      expect(heading()).toContain('not approved');
    });

    it('stays waiting while the profile changes in other ways', async () => {
      const page = await render();
      membership.profile.set({ status: 'pending', firstNames: 'Ama Serwaa' });
      await fixture.whenStable();

      expect(page.textContent).toContain('waiting for an admin to approve it');
    });

    it('shows straight after registering, before the new profile arrives', async () => {
      profileIs(null);
      const page = await render();
      (fixture.componentInstance as unknown as { registered(): void }).registered();
      await fixture.whenStable();

      expect(page.textContent).toContain('waiting for an admin to approve it');
      membership.profile.set({ status: 'pending', firstNames: 'Ama' });
      await fixture.whenStable();
      expect(page.textContent).toContain('waiting for an admin to approve it');
    });
  });

  it('tells a member whose registration was rejected, on opening the page', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profileIs({ status: 'rejected', firstNames: 'Ama' });
    await render();

    expect(heading()).toContain('not approved');
  });

  it('tells a deactivated member, closing the rest of the site (NKB-306)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profileIs({ status: 'deactivated', firstNames: 'Ama' });
    const page = await render();

    expect(heading()).toContain('deactivated');
    expect(page.querySelector('a[href="/profile"]')).toBeNull();
  });

  it('offers to delete the account where Home is the only page (NKB-309)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    for (const profile of [null, { status: 'rejected' }, { status: 'deactivated' }]) {
      profileIs(profile);
      const page = await render();
      // Loaded once in view: a placeholder until then.
      expect(page.querySelector('app-delete-account')).toBeNull();
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete);
      }
      expect(page.querySelector('app-delete-account')).not.toBeNull();
    }
  });

  it('leaves it to My profile for approved and pending members', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    for (const status of ['active', 'pending']) {
      profileIs({ status, firstNames: 'Ama' });
      const page = await render();
      expect(await fixture.getDeferBlocks()).toEqual([]);
      expect(page.querySelector('app-delete-account')).toBeNull();
    }
  });

  it('never gives an admin the form, as admins have no profile', async () => {
    for (const role of ['admin', 'primaryAdmin']) {
      api.get.mockResolvedValue({ uid: 'efua', role });
      const page = await render();
      expect(page.querySelector('app-profile-form')).toBeNull();
    }
    expect(membership.watch).not.toHaveBeenCalled();
  });

  it('offers to try again when the role or profile cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('unreachable'));
    const page = await render();

    expect(page.querySelector('[role="alert"]')?.textContent).toContain('could not be reached');
    expect(page.querySelector('a[href="/admins"]')).toBeNull();

    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profileIs(null);
    [...page.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!.click();
    await fixture.whenStable();
    expect(heading()).toContain('Complete your registration');
  });

  it('offers to try again when the profile cannot be watched', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    membership.watch.mockRejectedValue(new Error('offline'));
    const page = await render();

    expect(page.querySelector('[role="alert"]')?.textContent).toContain('could not be reached');
  });
});
