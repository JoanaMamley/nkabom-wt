import { TestBed } from '@angular/core/testing';
import { Confirmation, ConfirmationService } from 'primeng/api';

import { Members } from '../core/members';
import { Api } from '../core/api';
import { type DevAccount, DevAccountsPage } from './dev-accounts-page';

function account(uid: string, role: DevAccount['role'], extra: Partial<DevAccount> = {}) {
  return {
    uid,
    email: `${uid}@example.com`,
    emailVerified: true,
    disabled: false,
    providers: ['password'],
    createdAt: Date.parse('2026-11-28T10:00:00Z'),
    lastLoginAt: null,
    role,
    self: false,
    ...extra,
  } satisfies DevAccount;
}

describe('DevAccountsPage (NKB-214)', () => {
  let accounts: DevAccount[];
  const api = { get: vi.fn(), delete: vi.fn() };

  beforeEach(() => {
    accounts = [
      account('efua', 'primaryAdmin', { self: true }),
      account('ama', 'member', { providers: ['password', 'google.com'] }),
      account('yaw', null, { emailVerified: false }),
    ];
    api.get.mockReset().mockImplementation(async () => ({ accounts }));
    api.delete.mockReset().mockImplementation(async (path: string) => {
      accounts = accounts.filter(({ uid }) => !path.endsWith(`/${uid}`));
      return { deleted: true };
    });
    TestBed.configureTestingModule({
      imports: [DevAccountsPage],
      providers: [
        { provide: Api, useValue: api },
        { provide: Members, useValue: { forget: vi.fn() } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(DevAccountsPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const rows = () =>
      [...page.querySelectorAll('tbody tr')].map((row) => row.textContent?.replace(/\s+/g, ' '));
    return { fixture, page, confirmation, rows };
  }

  it('lists every account with its role and how it logs in, and says it is for testing', async () => {
    const { page, rows } = await render();

    expect(page.textContent).toContain('For development and testing only');
    expect(rows()).toHaveLength(3);
    expect(rows()[1]).toContain('ama@example.com');
    expect(rows()[1]).toContain('Member');
    expect(rows()[1]).toContain('Password, Google');
    expect(rows()[2]).toContain('Not set up');
    expect(rows()[2]).toContain('not confirmed');
  });

  it('offers no Delete on the Primary Admin’s own account', async () => {
    const { page } = await render();

    const buttons = [...page.querySelectorAll('tbody button')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(buttons).toEqual(['Delete ama@example.com', 'Delete yaw@example.com']);
  });

  it('deletes an account once it is confirmed, then lists the rest', async () => {
    const { fixture, page, confirmation, rows } = await render();
    const confirm = vi.spyOn(confirmation, 'confirm');

    page.querySelector<HTMLButtonElement>('button[aria-label="Delete ama@example.com"]')!.click();
    const asked = confirm.mock.calls[0][0] as Confirmation;
    expect(asked.message).toContain('ama@example.com');
    asked.accept!();
    await vi.waitFor(() => expect(page.querySelector('[role="status"]')).not.toBeNull());
    await fixture.whenStable();

    expect(api.delete).toHaveBeenCalledWith('/v1/dev/accounts/ama');
    expect(page.querySelector('[role="status"]')?.textContent).toContain(
      'ama@example.com has been deleted.',
    );
    expect(rows()).toHaveLength(2);
  });

  it('deletes nothing when the question is cancelled', async () => {
    const { page, confirmation } = await render();
    vi.spyOn(confirmation, 'confirm').mockImplementation((asked) => {
      asked.reject?.();
      return confirmation;
    });

    page.querySelector<HTMLButtonElement>('button[aria-label="Delete yaw@example.com"]')!.click();

    expect(api.delete).not.toHaveBeenCalled();
  });

  it('filters by email address', async () => {
    const { fixture, page, rows } = await render();
    const search = page.querySelector<HTMLInputElement>('#account-search')!;

    search.value = 'YAW';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    expect(rows()).toHaveLength(1);
    expect(page.querySelector('.count')?.textContent).toContain('1 of 3 accounts');
  });
});
