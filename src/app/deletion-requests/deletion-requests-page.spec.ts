import { TestBed } from '@angular/core/testing';

import { AccountDeletion } from '../core/account-deletion';
import { ApiError } from '../core/api';
import { Members } from '../core/members';
import { RecentSignIn } from '../core/recent-sign-in';
import { DeletionRequestsPage } from './deletion-requests-page';

describe('DeletionRequestsPage (FR-2.8, NKB-309)', () => {
  const request = (uid: string, name: string | null, status: string | null) => ({
    uid,
    email: `${uid}@example.com`,
    name,
    status,
    requestedAt: new Date(2026, 10, 2),
  });
  const deletion = { list: vi.fn(), complete: vi.fn() };
  const recentSignIn = { run: vi.fn() };
  const members = { forget: vi.fn() };

  beforeEach(() => {
    deletion.list
      .mockReset()
      .mockResolvedValue([request('ama', 'Ama Mensah', 'active'), request('esi', null, null)]);
    deletion.complete.mockReset().mockResolvedValue({ uid: 'ama', deleted: true, emailed: true });
    recentSignIn.run.mockReset().mockImplementation((call: () => Promise<unknown>) => call());
    members.forget.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountDeletion, useValue: deletion },
        { provide: RecentSignIn, useValue: recentSignIn },
        { provide: Members, useValue: members },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  async function render() {
    const fixture = TestBed.createComponent(DeletionRequestsPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const click = async (label: string) => {
      [...page.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.getAttribute('aria-label') === label)!
        .click();
      await fixture.whenStable();
    };
    return { page, text, click };
  }

  it('lists the requests with the date to delete each by', async () => {
    const { page, text } = await render();

    expect([...page.querySelectorAll('h2')].map((h) => h.textContent!.trim())).toEqual([
      'Ama Mensah',
      'esi@example.com',
    ]);
    expect(text()).toContain('Approved member. Asked 2 November 2026; delete by 2 December 2026.');
    expect(text()).toContain('Never registered.');
  });

  it('deletes an account once the admin confirms, through a recent sign-in', async () => {
    const { click, text } = await render();
    await click('Delete the account of Ama Mensah');

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('cannot be undone'));
    expect(recentSignIn.run).toHaveBeenCalledOnce();
    expect(deletion.complete).toHaveBeenCalledWith('ama');
    expect(text()).toContain('The account of Ama Mensah is deleted. They have been emailed.');
    expect(text()).not.toContain('ama@example.com');
    // So the members list and dashboard no longer count them (NKB-403).
    expect(members.forget).toHaveBeenCalled();
  });

  it('deletes nothing if the admin does not confirm', async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { click } = await render();
    await click('Delete the account of Ama Mensah');

    expect(deletion.complete).not.toHaveBeenCalled();
  });

  it('says when the member could not be emailed', async () => {
    deletion.complete.mockResolvedValue({ uid: 'ama', deleted: true, emailed: false });
    const { click, text } = await render();
    await click('Delete the account of Ama Mensah');

    expect(text()).toContain('could not be sent, so let them know another way');
  });

  it('drops a request the member cancelled meanwhile, saying so', async () => {
    deletion.complete.mockRejectedValue(new ApiError(404, 'There is no such request'));
    const { click, text } = await render();
    await click('Delete the account of Ama Mensah');

    expect(text()).toContain('There is no such request');
    expect(text()).not.toContain('Ama Mensah,');
    expect(text()).not.toContain('Approved member');
  });

  it('says when there are none', async () => {
    deletion.list.mockResolvedValue([]);
    const { text } = await render();

    expect(text()).toContain('No members have asked to delete their accounts.');
  });
});
