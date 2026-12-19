import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { type Member, MemberListView, Members } from '../core/members';
import type { MemberStatus } from '../core/profile';
import { MembersPage } from './members-page';

describe('MembersPage (NKB-401)', () => {
  const statuses: MemberStatus[] = ['pending', 'active', 'rejected', 'deactivated'];
  const surnames = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Osei'];
  /** 60 members, registered a minute apart, so Member59 is the newest. */
  const all: Member[] = Array.from({ length: 60 }, (_, i) => ({
    uid: `m${i}`,
    firstNames: `Member${i}`,
    surname: surnames[i % 5],
    dateOfBirth: '1998-03-01',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2000 + (i % 3),
    photoPath: `photos/m${i}/1.jpg`,
    status: statuses[i % 4],
    createdAt: new Date(2026, 10, 2, 9, i),
    updatedAt: new Date(2026, 10, 2, 9, i),
  }));
  const members = { list: vi.fn(), photoUrl: vi.fn(), view: vi.fn() };
  let view: MemberListView;

  beforeEach(() => {
    members.list.mockReset().mockResolvedValue(all);
    view = new MemberListView();
    members.view.mockReset().mockImplementation(async () => view);
    members.photoUrl
      .mockReset()
      .mockImplementation(async (path: string) => `https://worker.test/${path}?sig=x`);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Members, useValue: members }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(MembersPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    /** The names in the table, in order. */
    const names = () =>
      [...page.querySelectorAll('tbody td.name a')].map((link) => link.textContent!.trim());
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const type = async (value: string) => {
      const input = page.querySelector<HTMLInputElement>('#member-search')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    };
    const sortBy = async (heading: string) => {
      [...page.querySelectorAll<HTMLElement>('th')]
        .find((th) => th.textContent!.includes(heading))!
        .click();
      await settle();
    };
    return { fixture, page, text, names, type, sortBy, settle };
  }

  it('shows the first page of members, newest registration first, with a count', async () => {
    const { text, names } = await render();

    expect(text()).toContain('60 members.');
    expect(names()).toHaveLength(25);
    expect(names()[0]).toBe('Member59 Osei');
    expect(names()[24]).toBe('Member35 Mensah');
    expect(text()).toContain('1 to 25 of 60');
  });

  it('shows each column FR-3.2 asks for', async () => {
    const { page, text } = await render();
    const headings = [...page.querySelectorAll('th')].map((th) => th.textContent!.trim());

    expect(headings).toEqual(
      expect.arrayContaining([
        'Photo',
        'Name',
        'Date of birth',
        'Course or occupation',
        expect.stringContaining('Graduation year'),
        'Status',
        'Registered',
      ]),
    );
    expect(text()).toContain('1 Mar 1998');
    expect(text()).toContain('Civil engineer');
    expect(text()).toContain('2 Nov 2026');
    expect(text()).toContain('Deactivated');
  });

  it("links each name to the member's full record (NKB-402)", async () => {
    const { page } = await render();
    const link = page.querySelector<HTMLAnchorElement>('tbody td.name a')!;

    expect(link.textContent!.trim()).toBe('Member59 Osei');
    expect(link.getAttribute('href')).toBe('/admin/members/m59');
  });

  it('fetches photos for the rows on the page only', async () => {
    const { page, settle } = await render();
    await settle();

    expect(members.photoUrl).toHaveBeenCalledTimes(25);
    expect(members.photoUrl).toHaveBeenCalledWith('photos/m59/1.jpg');
    expect(members.photoUrl).not.toHaveBeenCalledWith('photos/m0/1.jpg');
    const photo = page.querySelector<HTMLImageElement>('img[alt="Photo of Member59 Osei"]');
    expect(photo?.src).toBe('https://worker.test/photos/m59/1.jpg?sig=x');
  });

  it('searches by name, back on the first page', async () => {
    const { text, names, type, fixture, settle } = await render();
    fixture.componentInstance['first'].set(25);
    await settle();

    await type('member1');

    // Member1 and Member10 to Member19.
    expect(names()).toHaveLength(11);
    expect(names()).toContain('Member1 Owusu');
    expect(text()).toContain('11 of 60 members match.');
  });

  it('filters by status and graduation year, together with the search', async () => {
    const { names, text, fixture, settle } = await render();
    const page = fixture.componentInstance;

    page['setStatus']('pending');
    await settle();
    expect(names()).toHaveLength(15);

    page['setGraduationYear'](2000);
    await settle();
    // i % 4 === 0 and i % 3 === 0: 0, 12, 24, 36, 48.
    expect(names()).toEqual([
      'Member48 Asante',
      'Member36 Owusu',
      'Member24 Osei',
      'Member12 Boateng',
      'Member0 Mensah',
    ]);
    expect(text()).toContain('5 of 60 members match.');
  });

  it('says when nothing matches, and clears the search and filters', async () => {
    const { text, names, type, page } = await render();

    await type('kwame');
    expect(text()).toContain('No members match.');

    page.querySelector<HTMLButtonElement>('button.link')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(names()).toHaveLength(25);
    expect(text()).toContain('60 members.');
  });

  it('sorts by a column heading, and back the other way', async () => {
    const { names, sortBy } = await render();

    await sortBy('Name');
    expect(names()[0]).toBe('Member3 Asante');

    await sortBy('Name');
    expect(names()[0]).toBe('Member56 Owusu');
  });

  it('finds the list as the admin left it on coming back (NKB-402)', async () => {
    const first = await render();
    await first.type('member1');
    first.fixture.destroy();

    const { names, page, text } = await render();

    expect(page.querySelector<HTMLInputElement>('#member-search')!.value).toBe('member1');
    expect(names()).toHaveLength(11);
    expect(text()).toContain('11 of 60 members match.');
  });

  it('reads the list again on Refresh, keeping the search', async () => {
    const { type, page, names, settle } = await render();
    await type('member1');
    members.list.mockResolvedValue([...all, { ...all[0], uid: 'new', firstNames: 'Member100' }]);

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Refresh')!
      .click();
    await settle();

    expect(members.list).toHaveBeenLastCalledWith(true);
    expect(names()).toHaveLength(12);
  });

  it('keeps the list on show when Refresh fails, and says so', async () => {
    const { page, names, text, settle } = await render();
    members.list.mockRejectedValue(new Error('offline'));

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Refresh')!
      .click();
    await settle();

    expect(names()).toHaveLength(25);
    expect(text()).toContain('The list could not be refreshed.');
  });

  it('pages through the list', async () => {
    const { names, page, settle } = await render();

    page.querySelector<HTMLButtonElement>('.p-paginator-next')!.click();
    await settle();

    expect(names()[0]).toBe('Member34 Osei');
    expect(names()).toHaveLength(25);
  });

  it('says so when the list could not be read, and tries again', async () => {
    members.list.mockRejectedValueOnce(new Error('offline'));
    const { text, page, settle } = await render();

    expect(text()).toContain('Something went wrong');

    page.querySelector<HTMLButtonElement>('.actions button')!.click();
    await settle();
    expect(text()).toContain('60 members.');
  });

  it('says Nkabom could not be reached when Firestore is offline', async () => {
    members.list.mockRejectedValue(Object.assign(new Error('offline'), { code: 'unavailable' }));
    const { text } = await render();

    expect(text()).toContain('Nkabom could not be reached');
  });

  it('announces the count but not the clear button', async () => {
    const { page, type } = await render();
    await type('member1');

    const status = page.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('11 of 60 members match.');
    expect(status.querySelector('button')).toBeNull();
  });

  it('says only admins can see the list when the rules refuse it', async () => {
    members.list.mockRejectedValue(
      Object.assign(new Error('denied'), { code: 'permission-denied' }),
    );
    const { text } = await render();

    expect(text()).toContain('Only admins can see the members list');
  });
});
