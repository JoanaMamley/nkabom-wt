import { type ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { Constitution } from '../core/constitution';
import { MyProfile } from '../core/profile';
import { Session } from '../core/session';
import { HomePage } from './home-page';

describe('HomePage', () => {
  const api = { get: vi.fn() };
  const profile = { load: vi.fn(), register: vi.fn(), uploadPhoto: vi.fn() };
  let fixture: ComponentFixture<HomePage>;

  beforeEach(async () => {
    api.get.mockReset();
    profile.load.mockReset().mockResolvedValue({ status: 'active' });
    TestBed.configureTestingModule({
      imports: [HomePage],
      providers: [
        provideRouter([]),
        { provide: Api, useValue: api },
        { provide: MyProfile, useValue: profile },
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

  it('offers a Primary Admin the page to manage admins (FR-1.6, FR-1.7)', async () => {
    api.get.mockResolvedValue({ uid: 'efua', role: 'primaryAdmin' });
    const page = await render();

    expect(page.querySelector('a[href="/admins"]')?.textContent).toContain('Manage admins');
  });

  it('offers it to no one else', async () => {
    for (const result of [{ role: 'admin' }, { role: 'member' }]) {
      api.get.mockResolvedValue(result);
      expect((await render()).querySelector('a[href="/admins"]')).toBeNull();
    }
  });

  it('gives a member with no profile the registration form (FR-2.1, NKB-301)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profile.load.mockResolvedValue(null);
    const page = await render();

    expect(profile.load).toHaveBeenCalledWith('ama');
    expect(page.querySelector('h1')?.textContent).toContain('Complete your registration');
    const [form] = await fixture.getDeferBlocks();
    await form.render(DeferBlockState.Complete);
    expect(page.querySelector('app-profile-form form')).not.toBeNull();
  });

  it('tells a pending member their registration awaits approval (FR-2.9)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profile.load.mockResolvedValue({ status: 'pending' });
    const page = await render();

    expect(page.textContent).toContain('waiting for an admin to approve it');
    expect(page.querySelector('app-profile-form')).toBeNull();
  });

  it('greets an approved member by name, with a link to their details (NKB-304)', async () => {
    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profile.load.mockResolvedValue({ status: 'active', firstNames: 'Ama Serwaa' });
    const page = await render();

    expect(page.querySelector('h1')?.textContent).toContain('Welcome, Ama Serwaa');
    expect(page.querySelector('a[href="/profile"]')).not.toBeNull();
  });

  it('never gives an admin the form, as admins have no profile', async () => {
    for (const role of ['admin', 'primaryAdmin']) {
      api.get.mockResolvedValue({ uid: 'efua', role });
      const page = await render();
      expect(page.querySelector('app-profile-form')).toBeNull();
    }
    expect(profile.load).not.toHaveBeenCalled();
  });

  it('offers to try again when the role or profile cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('unreachable'));
    const page = await render();

    expect(page.querySelector('[role="alert"]')?.textContent).toContain('could not be reached');
    expect(page.querySelector('a[href="/admins"]')).toBeNull();

    api.get.mockResolvedValue({ uid: 'ama', role: 'member' });
    profile.load.mockResolvedValue(null);
    [...page.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!.click();
    await fixture.whenStable();
    expect(page.querySelector('h1')?.textContent).toContain('Complete your registration');
  });
});
