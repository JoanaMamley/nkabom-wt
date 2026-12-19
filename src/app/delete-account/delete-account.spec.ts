import { TestBed } from '@angular/core/testing';

import { AccountDeletion } from '../core/account-deletion';
import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import { DeleteAccount } from './delete-account';

describe('DeleteAccount (FR-2.8, NKB-309)', () => {
  const deletion = { requestedAt: vi.fn(), request: vi.fn(), cancel: vi.fn() };

  beforeEach(() => {
    deletion.requestedAt.mockReset().mockResolvedValue(null);
    deletion.request.mockReset().mockResolvedValue(new Date(2026, 10, 30));
    deletion.cancel.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountDeletion, useValue: deletion },
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: 'ama' }) } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(DeleteAccount);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => document.body.textContent!.replace(/\s+/g, ' ');
    const click = async (label: string) => {
      [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.trim() === label)!
        .click();
      await fixture.whenStable();
    };
    return { fixture, page, text, click };
  }

  it('asks for the account to be deleted once the member confirms in the dialog', async () => {
    const { click, text } = await render();
    await click('Delete my account');

    expect(text()).toContain('your login, so you can no longer log in');
    expect(deletion.request).not.toHaveBeenCalled();
    await click('Ask to delete my account');

    expect(deletion.request).toHaveBeenCalledOnce();
    expect(text()).toContain('You asked on 30 November 2026 for your account to be deleted');
    expect(text()).toContain('Your request is sent.');
  });

  it('asks for nothing when the member keeps their account', async () => {
    const { click } = await render();
    await click('Delete my account');
    await click('Keep my account');

    expect(deletion.request).not.toHaveBeenCalled();
  });

  it('shows a request already made, which the member can cancel', async () => {
    deletion.requestedAt.mockResolvedValue(new Date(2026, 10, 2));
    const { click, text } = await render();

    expect(deletion.requestedAt).toHaveBeenCalledWith('ama');
    expect(text()).toContain('You asked on 2 November 2026');
    await click('Cancel my request');

    expect(deletion.cancel).toHaveBeenCalledOnce();
    expect(text()).toContain('Your request is cancelled, and your account stays.');
    expect(text()).toContain('Delete my account');
  });

  it('shows why the request failed, with the dialog closed', async () => {
    deletion.request.mockRejectedValue(new ApiError(0, 'The server could not be reached.'));
    const { click, page } = await render();
    await click('Delete my account');
    await click('Ask to delete my account');

    expect(page.querySelector('[role="alert"]')!.textContent).toContain(
      'The server could not be reached.',
    );
    expect(page.textContent).not.toContain('You asked on');
  });

  it('says so when it cannot tell whether a request was made', async () => {
    deletion.requestedAt.mockRejectedValue(new Error('offline'));
    const { page } = await render();

    expect(page.textContent).toContain('could not be loaded');
  });
});
