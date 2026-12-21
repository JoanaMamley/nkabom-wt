import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { MAX_EXPORT_MEMBERS, MemberExport, TOO_MANY_TO_EXPORT } from '../core/member-export';
import { type Member, MemberListView, Members } from '../core/members';
import type { MemberStatus } from '../core/profile';
import { NOT_CONFIRMED } from '../core/recent-sign-in';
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
    // Every fifth member last accepted 1.0; the rest the current 2.0 (NKB-703).
    constitutionVersionId: i % 5 === 0 ? 'v1' : 'v2',
    constitutionVersion: i % 5 === 0 ? '1.0' : '2.0',
  }));
  const current = { id: 'v2', version: '2.0' };
  const constitution = { loadIndex: vi.fn() };
  const members = { list: vi.fn(), photoUrl: vi.fn(), view: vi.fn() };
  const memberExport = { download: vi.fn() };
  let view: MemberListView;

  beforeEach(() => {
    members.list.mockReset().mockResolvedValue(all);
    constitution.loadIndex.mockReset().mockResolvedValue({ current, versions: [current] });
    memberExport.download.mockReset().mockResolvedValue('nkabom-members-2026-12-19.xlsx');
    view = new MemberListView();
    members.view.mockReset().mockImplementation(async () => view);
    members.photoUrl
      .mockReset()
      .mockImplementation(async (path: string) => `https://worker.test/${path}?sig=x`);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Members, useValue: members },
        { provide: MemberExport, useValue: memberExport },
        { provide: Constitution, useValue: constitution },
      ],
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

  describe('who has accepted the current constitution version (FR-6.10, NKB-703)', () => {
    /** The member a row is for, by its name link. */
    const uidOf = (row: Element) =>
      row.querySelector('td.name a')!.getAttribute('href')!.split('/').pop()!;

    it('shows the version each member accepted, marking a pending or approved one still to accept the current', async () => {
      const { page } = await render();
      const rows = [...page.querySelectorAll('tbody tr')];
      const cell = (uid: string) =>
        rows.find((row) => uidOf(row) === uid)!.querySelector('td.constitution')!.textContent!;

      // m55: 1.0, rejected, so not held to it; m45: 1.0, active; m59: 2.0.
      expect(cell('m59').trim()).toBe('2.0');
      expect(cell('m45').replace(/\s+/g, ' ').trim()).toBe('1.0 To accept');
      expect(cell('m55').trim()).toBe('1.0');
    });

    it('filters to those still to accept it, and to those who have', async () => {
      const { fixture, settle, page } = await render();
      fixture.componentInstance['setConstitutionFilter']('toAccept');
      await settle();
      const toAcceptUids = [...page.querySelectorAll('tbody tr')].map(uidOf);

      // Of m0, m5 … m55, the pending (i % 4 === 0) and active (i % 4 === 1) ones.
      expect(toAcceptUids.sort()).toEqual(['m0', 'm20', 'm25', 'm40', 'm45', 'm5'].sort());

      fixture.componentInstance['setConstitutionFilter']('accepted');
      await settle();
      expect(page.textContent).toContain('48 of 60 members match.');
    });

    it('leaves out the filter, and marks no one, if the current version cannot be read', async () => {
      constitution.loadIndex.mockRejectedValue(new Error('offline'));
      const { page, text } = await render();

      expect(page.querySelector('#constitution-filter')).toBeNull();
      expect(text()).not.toContain('To accept');
      expect(text()).toContain('60 members.');
    });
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

  describe('export (FR-3.6, NKB-404)', () => {
    const exportButton = (page: HTMLElement) =>
      [...page.querySelectorAll<HTMLButtonElement>('.count button')].find((button) =>
        button.textContent!.includes('Export'),
      )!;

    /** Opens the Export menu and picks a choice from it. */
    async function choose(page: HTMLElement, settle: () => Promise<void>, label: string) {
      exportButton(page).click();
      await settle();
      const item = [...document.querySelectorAll<HTMLElement>('.p-menu-item-link')].find((link) =>
        link.textContent!.includes(label),
      );
      expect(item).toBeDefined();
      item!.click();
      await settle();
    }

    it('exports every member on show, all pages, in the list order, as Excel', async () => {
      const { page, settle, text, fixture } = await render();
      fixture.componentInstance['setStatus']('pending');
      await settle();

      await choose(page, settle, 'Excel');

      expect(memberExport.download).toHaveBeenCalledTimes(1);
      const [exported, format, filters] = memberExport.download.mock.calls[0];
      expect(format).toBe('xlsx');
      expect(filters).toEqual({
        search: '',
        status: 'pending',
        graduationYear: null,
        constitution: null,
      });
      // The 15 pending members, newest first, as the list shows them.
      expect(exported).toHaveLength(15);
      expect(exported.every((member: Member) => member.status === 'pending')).toBe(true);
      expect(exported[0].uid).toBe('m56');
      expect(text()).toContain('15 members saved to nkabom-members-2026-12-19.xlsx.');
    });

    it('exports as CSV', async () => {
      const { page, settle } = await render();

      await choose(page, settle, 'CSV');

      expect(memberExport.download.mock.calls[0][0]).toHaveLength(60);
      expect(memberExport.download.mock.calls[0][1]).toBe('csv');
    });

    it('says to narrow the list, without asking anything, when it holds too many to export', async () => {
      const many = Array.from({ length: MAX_EXPORT_MEMBERS + 1 }, (_, i) => ({
        ...all[0],
        uid: `x${i}`,
      }));
      members.list.mockResolvedValue(many);
      const { page, settle, text } = await render();

      await choose(page, settle, 'CSV');

      expect(memberExport.download).not.toHaveBeenCalled();
      expect(text()).toContain(TOO_MANY_TO_EXPORT);
    });

    it('cannot export when no member matches', async () => {
      const { page, type } = await render();
      await type('nobody at all');

      expect(exportButton(page).disabled).toBe(true);
    });

    it('says so when the export is refused, and that nothing was exported if not confirmed', async () => {
      const { page, settle, text } = await render();
      memberExport.download.mockRejectedValueOnce(new ApiError(403, NOT_CONFIRMED));

      await choose(page, settle, 'CSV');
      expect(text()).toContain('Nothing was exported, as you did not confirm it was you.');

      memberExport.download.mockRejectedValueOnce(new ApiError(500, 'Something went wrong'));
      await choose(page, settle, 'CSV');
      expect(page.querySelector('.export-message[role="alert"]')!.textContent).toContain(
        'Something went wrong',
      );
    });
  });
});
