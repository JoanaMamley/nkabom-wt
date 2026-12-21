import { TestBed } from '@angular/core/testing';

import { ApiError } from '../core/api';
import { Members } from '../core/members';
import { Registrations } from '../core/registrations';
import { RegistrationsPage } from './registrations-page';

describe('RegistrationsPage (NKB-305, NKB-307)', () => {
  const registration = (uid: string, firstNames: string, duplicates: unknown[] = []) => ({
    uid,
    email: `${uid}@example.com`,
    firstNames,
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    photoPath: `photos/${uid}/1.jpg`,
    createdAt: new Date(2026, 10, 2, 9, 0),
    duplicates,
  });
  const duplicate = {
    uid: 'ama2',
    firstNames: 'Ama',
    surname: 'Mensah',
    status: 'active',
    createdAt: new Date(2026, 0, 5),
  };
  const registrations = { list: vi.fn(), approve: vi.fn(), reject: vi.fn(), photoUrl: vi.fn() };
  const members = { forget: vi.fn() };

  beforeEach(() => {
    registrations.list
      .mockReset()
      .mockResolvedValue([registration('esi', 'Esi'), registration('ama', 'Ama', [duplicate])]);
    registrations.approve.mockReset().mockResolvedValue({ status: 'active', emailed: true });
    registrations.reject.mockReset().mockResolvedValue({ status: 'rejected', emailed: true });
    members.forget.mockReset();
    registrations.photoUrl
      .mockReset()
      .mockImplementation(async (path: string) => `https://worker.test/${path}?sig=x`);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: Registrations, useValue: registrations },
        { provide: Members, useValue: members },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  async function render() {
    const fixture = TestBed.createComponent(RegistrationsPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const click = async (label: string) => {
      [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === label)!
        .click();
      await fixture.whenStable();
    };
    return { fixture, page, text, click };
  }

  it('lists each pending registration with its details and photo, oldest first', async () => {
    const { page, text } = await render();

    expect([...page.querySelectorAll('.pending h2')].map((h) => h.textContent!.trim())).toEqual([
      'Esi Mensah',
      'Ama Mensah',
    ]);
    expect(text()).toContain('2 registrations are waiting for approval');
    expect(text()).toContain('esi@example.com');
    expect(text()).toContain('1 March 1998');
    expect(text()).toContain('2 November 2026 at 09:00');
    expect(page.querySelector<HTMLImageElement>('img.photo')!.src).toContain('photos/esi/1.jpg');
  });

  it('warns of a possible duplicate, naming the matching profile (FR-2.6)', async () => {
    const { page } = await render();
    const [esi, ama] = [...page.querySelectorAll('.pending > li')];

    expect(esi.querySelector('p-message')).toBeNull();
    const warning = ama.querySelector('p-message')!.textContent!.replace(/\s+/g, ' ');
    expect(warning).toContain('Possible duplicate.');
    expect(warning).toContain('Ama Mensah, an approved member, registered 5 January 2026');
  });

  it('approves a registration, taking it off the list and saying the member was emailed', async () => {
    const { click, text } = await render();
    await click('Approve Esi Mensah');

    expect(window.confirm).not.toHaveBeenCalled();
    expect(registrations.approve).toHaveBeenCalledWith('esi');
    expect(text()).toContain('Esi Mensah is approved. They have been emailed.');
    expect(text()).not.toContain('esi@example.com');
    expect(text()).toContain('1 registration is waiting');
    // So the members list and dashboard read the new status (NKB-403).
    expect(members.forget).toHaveBeenCalled();
  });

  it('still approves a possible duplicate once the admin confirms it is someone else (NKB-305)', async () => {
    const { click } = await render();
    await click('Approve Ama Mensah');

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('different person'));
    expect(registrations.approve).toHaveBeenCalledWith('ama');
  });

  it('does not approve a possible duplicate if the admin does not confirm', async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { click } = await render();
    await click('Approve Ama Mensah');

    expect(registrations.approve).not.toHaveBeenCalled();
  });

  it('rejects with the reason the admin gives', async () => {
    const { click, fixture, text } = await render();
    await click('Reject Esi Mensah');
    const reason = document.querySelector<HTMLTextAreaElement>('#rejection-reason')!;
    reason.value = 'Not a WomensTrust alumna.';
    reason.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    await click('Reject');

    expect(registrations.reject).toHaveBeenCalledWith('esi', 'Not a WomensTrust alumna.');
    expect(text()).toContain('Esi Mensah is rejected.');
  });

  it('rejects nothing when the dialog is cancelled', async () => {
    const { click } = await render();
    await click('Reject Esi Mensah');
    await click('Cancel');

    expect(registrations.reject).not.toHaveBeenCalled();
  });

  it('says when the member could not be emailed', async () => {
    registrations.approve.mockResolvedValue({ status: 'active', emailed: false });
    const { click, text } = await render();
    await click('Approve Esi Mensah');

    expect(text()).toContain('could not be sent, so let them know another way');
  });

  it('takes a registration another admin decided off the list, saying so', async () => {
    registrations.approve.mockRejectedValue(
      new ApiError(409, 'This registration has already been decided'),
    );
    const { click, text } = await render();
    await click('Approve Esi Mensah');

    expect(text()).toContain('This registration has already been decided');
    expect(text()).not.toContain('esi@example.com');
  });

  it('takes a registration that no longer exists off the list, saying so', async () => {
    registrations.reject.mockRejectedValue(new ApiError(404, 'There is no such registration'));
    const { click, text } = await render();
    await click('Reject Esi Mensah');
    await click('Reject');

    expect(text()).toContain('There is no such registration');
    expect(text()).not.toContain('esi@example.com');
  });

  it('keeps a registration on the list when the decision fails for another reason', async () => {
    registrations.approve.mockRejectedValue(new ApiError(0, 'The server could not be reached.'));
    const { click, text } = await render();
    await click('Approve Esi Mensah');

    expect(text()).toContain('The server could not be reached.');
    expect(text()).toContain('esi@example.com');
  });

  it('says when none are waiting', async () => {
    registrations.list.mockResolvedValue([]);
    const { text } = await render();

    expect(text()).toContain('No registrations are waiting for approval.');
  });

  it('offers to try again when the list cannot be loaded', async () => {
    registrations.list.mockRejectedValueOnce(new ApiError(0, 'The server could not be reached.'));
    const { click, text } = await render();

    expect(text()).toContain('The server could not be reached.');
    await click('Try again');
    expect(text()).toContain('Esi Mensah');
  });
});
