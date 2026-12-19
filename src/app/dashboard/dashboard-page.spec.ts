import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { type Member, MemberListView, Members } from '../core/members';
import type { MemberStatus, Stage } from '../core/profile';
import { PendingRegistrations } from '../core/pending-registrations';
import { DashboardPage } from './dashboard-page';

describe('DashboardPage (FR-3.9, NKB-403)', () => {
  const member = (
    uid: string,
    status: MemberStatus,
    stage: Stage,
    graduationYear: number,
  ): Member => ({
    uid,
    firstNames: uid,
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    stage,
    courseOrOccupation: 'Civil engineer',
    graduationYear,
    photoPath: `photos/${uid}/1.jpg`,
    status,
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 1),
  });
  const all = [
    member('a', 'active', 'student', 2027),
    member('b', 'active', 'graduate', 2020),
    member('c', 'active', 'graduate', 2020),
    member('d', 'pending', 'student', 2028),
    member('e', 'pending', 'graduate', 2019),
    member('f', 'rejected', 'graduate', 2019),
    member('g', 'deactivated', 'graduate', 2018),
  ];
  const members = { list: vi.fn(), view: vi.fn() };
  const pendingCount = signal<number | null>(null);
  let view: MemberListView;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    members.list.mockReset().mockResolvedValue(all);
    view = new MemberListView();
    members.view.mockReset().mockImplementation(async () => view);
    pendingCount.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Members, useValue: members },
        { provide: PendingRegistrations, useValue: { count: pendingCount } },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  async function render() {
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const cards = () =>
      [...page.querySelectorAll('.card')].map((card) =>
        card.textContent!.replace(/\s+/g, ' ').trim(),
      );
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    return { fixture, page, text, cards, settle };
  }

  it('counts approved members, students, graduates and registrations waiting', async () => {
    const { cards } = await render();

    expect(cards()).toEqual([
      '3 Members Approved',
      '1 Student',
      '2 Graduates or working',
      '2 Waiting for approval Review them',
    ]);
  });

  it('shows students and graduates as shares adding up to 100%, for screen readers too', async () => {
    const { page } = await render();
    const meter = page.querySelector('p-metergroup')!;

    expect(meter.textContent).toContain('Students (33%)');
    expect(meter.textContent).toContain('Graduates or working (67%)');
    expect(meter.getAttribute('aria-valuemax')).toBe('100');
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
  });

  it('counts approved members per graduation year, latest first', async () => {
    const { page } = await render();
    const rows = [...page.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('td')].slice(0, 2).map((cell) => cell.textContent!.trim()),
    );

    expect(rows).toEqual([
      ['2027', '1'],
      ['2020', '2'],
    ]);
  });

  it('counts the other records too, so everything on the list is accounted for', async () => {
    const { text } = await render();

    expect(text()).toContain('Also on record: 1 deactivated and 1 not approved.');
  });

  it('follows the live count of registrations waiting as each is decided', async () => {
    pendingCount.set(2);
    const { cards, settle } = await render();

    pendingCount.set(1);
    await settle();
    expect(cards()[3]).toBe('1 Waiting for approval Review them');

    pendingCount.set(0);
    await settle();
    expect(cards()[3]).toBe('0 Waiting for approval None to review');
  });

  it('opens the Members page on what a count counts', async () => {
    const { page } = await render();

    page.querySelector<HTMLButtonElement>('button.card')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(view.status()).toBe('active');
    expect(view.graduationYear()).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/admin/members');

    view.search.set('ama');
    page
      .querySelector<HTMLButtonElement>('[aria-label="Show the members of graduation year 2020"]')!
      .click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(view.status()).toBe('active');
    expect(view.graduationYear()).toBe(2020);
    expect(view.search()).toBe('');
  });

  it('links the registrations waiting to the Registrations page', async () => {
    const { page } = await render();

    expect(page.querySelector('a.card')!.getAttribute('href')).toBe('/admin/registrations');
  });

  it('reads the list again on Refresh now', async () => {
    const { page, cards, settle } = await render();
    members.list.mockResolvedValue([...all, member('h', 'active', 'student', 2027)]);

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Refresh now')!
      .click();
    await settle();

    expect(members.list).toHaveBeenLastCalledWith(true);
    expect(cards()[0]).toBe('4 Members Approved');
  });

  it('says when there are no approved members yet', async () => {
    members.list.mockResolvedValue([member('d', 'pending', 'student', 2028)]);
    const { text, page } = await render();

    expect(text()).toContain('No approved members yet.');
    expect(page.querySelector('p-metergroup')).toBeNull();
  });

  it('says so when the list cannot be read', async () => {
    members.list.mockRejectedValue(Object.assign(new Error('no'), { code: 'unavailable' }));
    const { text } = await render();

    expect(text()).toContain('Nkabom could not be reached');
  });
});
