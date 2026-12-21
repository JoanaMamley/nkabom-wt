import { TestBed } from '@angular/core/testing';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import {
  filterMembers,
  LIST_MAX_AGE_MS,
  Members,
  graduationYears,
  type Member,
  matchesName,
  type MemberFilters,
  normalizeName,
  sortMembers,
  summarize,
} from './members';
import type { MemberStatus } from './profile';

function member(uid: string, changes: Partial<Member> = {}): Member {
  return {
    uid,
    firstNames: 'Ama',
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    photoPath: `photos/${uid}/1.jpg`,
    status: 'active',
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 1),
    ...changes,
  };
}

const NO_FILTERS: MemberFilters = {
  search: '',
  status: null,
  graduationYear: null,
  constitution: null,
};

describe('the members list (NKB-401)', () => {
  describe('searching by name', () => {
    const ama = member('ama', { firstNames: 'Ama Serwaa', surname: 'Mensah-Bonsu' });

    it('finds the start of either name, or any part, ignoring case', () => {
      expect(matchesName(ama, 'ama')).toBe(true);
      expect(matchesName(ama, 'MENS')).toBe(true);
      expect(matchesName(ama, 'serwaa')).toBe(true);
      expect(matchesName(ama, 'bonsu')).toBe(true);
      expect(matchesName(ama, 'kofi')).toBe(false);
    });

    it('finds the whole name in either order, with extra spaces', () => {
      expect(matchesName(ama, '  ama   serwaa mensah ')).toBe(true);
      expect(matchesName(ama, 'mensah-bonsu ama')).toBe(true);
    });

    it('ignores accents on either side', () => {
      expect(matchesName(member('a', { firstNames: 'Adwoa', surname: 'Bénéwaa' }), 'benewaa')).toBe(
        true,
      );
      expect(matchesName(member('b', { surname: 'Agyei' }), 'Agyéi')).toBe(true);
      expect(normalizeName(' Ẹ̀ṣẹ́  Ọ̀kọ́ ')).toBe('ese oko');
    });

    it('treats hyphens as spaces and ignores apostrophes', () => {
      expect(matchesName(ama, 'mensah bonsu')).toBe(true);
      expect(matchesName(member('b', { firstNames: 'Kezia', surname: "O'Brien" }), 'obrien')).toBe(
        true,
      );
      expect(matchesName(member('c', { surname: 'O’Brien' }), "o'brien")).toBe(true);
    });

    it('finds everyone with an empty search', () => {
      expect(matchesName(ama, '   ')).toBe(true);
    });
  });

  describe('with 1,000 members', () => {
    const statuses: MemberStatus[] = ['pending', 'active', 'rejected', 'deactivated'];
    const surnames = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Osei'];
    const members = Array.from({ length: 1000 }, (_, i) =>
      member(`m${i}`, {
        firstNames: `Member${i}`,
        surname: surnames[i % 5],
        status: statuses[i % 4],
        graduationYear: 1990 + (i % 40),
        createdAt: new Date(2026, 0, 1, 0, i),
      }),
    );

    it('filters by status', () => {
      const shown = filterMembers(members, { ...NO_FILTERS, status: 'pending' });

      expect(shown).toHaveLength(250);
      expect(shown.every(({ status }) => status === 'pending')).toBe(true);
    });

    it('filters by graduation year', () => {
      const shown = filterMembers(members, { ...NO_FILTERS, graduationYear: 2005 });

      expect(shown).toHaveLength(25);
      expect(shown.every(({ graduationYear }) => graduationYear === 2005)).toBe(true);
    });

    it('combines the search with both filters', () => {
      // 2011 is i % 40 === 21, all active; of those, only 101, 141 and 181 start Member1.
      const shown = filterMembers(members, {
        ...NO_FILTERS,
        search: 'member1',
        status: 'active',
        graduationYear: 2011,
      });

      expect(shown.map(({ uid }) => uid)).toEqual(['m101', 'm141', 'm181']);
      expect(
        filterMembers(members, { ...NO_FILTERS, status: 'pending', graduationYear: 2011 }),
      ).toEqual([]);
    });

    it('finds one member by name', () => {
      expect(filterMembers(members, { ...NO_FILTERS, search: 'member123 ' })).toEqual([
        members[123],
      ]);
    });

    it('searches, filters and sorts them all in well under a frame', () => {
      const started = performance.now();
      sortMembers(filterMembers(members, { ...NO_FILTERS, search: 'mem' }), 'name', 1);

      expect(performance.now() - started).toBeLessThan(100);
    });

    it('lists each graduation year once, latest first', () => {
      const years = graduationYears(members);

      expect(years).toHaveLength(40);
      expect(years[0]).toBe(2029);
      expect(years.at(-1)).toBe(1990);
    });
  });

  describe('sorting', () => {
    const esi = member('esi', {
      firstNames: 'Esi',
      surname: 'Owusu',
      dateOfBirth: '2001-07-09',
      courseOrOccupation: 'nursing',
      graduationYear: 2024,
      status: 'pending',
      createdAt: new Date(2026, 5, 1),
    });
    const ama = member('ama', {
      firstNames: 'Ama',
      surname: 'Mensah',
      dateOfBirth: '1995-01-20',
      courseOrOccupation: 'Accountant',
      graduationYear: 2018,
      status: 'deactivated',
      createdAt: new Date(2026, 1, 1),
    });
    const abena = member('abena', {
      firstNames: 'Abena',
      surname: 'Mensah',
      dateOfBirth: '1999-11-02',
      courseOrOccupation: 'Teacher',
      graduationYear: 2018,
      status: 'active',
      createdAt: new Date(2026, 3, 1),
    });
    const all = [esi, ama, abena];
    const uids = (members: Member[]) => members.map(({ uid }) => uid);

    it('sorts by surname, then first names', () => {
      expect(uids(sortMembers(all, 'name', 1))).toEqual(['abena', 'ama', 'esi']);
      expect(uids(sortMembers(all, 'name', -1))).toEqual(['esi', 'ama', 'abena']);
    });

    it('sorts by date of birth, course or occupation ignoring case, and registration date', () => {
      expect(uids(sortMembers(all, 'dateOfBirth', 1))).toEqual(['ama', 'abena', 'esi']);
      expect(uids(sortMembers(all, 'courseOrOccupation', 1))).toEqual(['ama', 'esi', 'abena']);
      expect(uids(sortMembers(all, 'createdAt', -1))).toEqual(['esi', 'abena', 'ama']);
    });

    it('sorts by status in the order a registration goes through', () => {
      expect(uids(sortMembers(all, 'status', 1))).toEqual(['esi', 'abena', 'ama']);
    });

    it('keeps members alike in the column in name order', () => {
      expect(uids(sortMembers(all, 'graduationYear', 1))).toEqual(['abena', 'ama', 'esi']);
      expect(uids(sortMembers(all, 'graduationYear', -1))).toEqual(['esi', 'abena', 'ama']);
    });

    it('leaves the list it was given as it was', () => {
      sortMembers(all, 'name', 1);
      expect(uids(all)).toEqual(['esi', 'ama', 'abena']);
    });
  });
});

describe('Members keeps the list (NKB-402)', () => {
  let uid = 'kofi';
  let service: Members;
  let readAll: ReturnType<typeof vi.fn>;
  let readOne: ReturnType<typeof vi.fn>;
  const ama = member('ama');
  const esi = member('esi', { firstNames: 'Esi' });

  beforeEach(() => {
    uid = 'kofi';
    TestBed.configureTestingModule({
      providers: [
        { provide: Accounts, useValue: { currentUser: async () => (uid ? { uid } : null) } },
        { provide: Api, useValue: {} },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
      ],
    });
    service = TestBed.inject(Members);
    // The Firestore reads themselves, which need the SDK.
    const internals = service as unknown as Record<string, unknown>;
    readAll = vi.fn(async () => [ama, esi]);
    readOne = vi.fn();
    internals['readAll'] = readAll;
    internals['readOne'] = readOne;
  });

  afterEach(() => vi.restoreAllMocks());

  it('reads the list once for a few minutes, and again when fresh is asked for', async () => {
    await service.list();
    expect(await service.list()).toEqual([ama, esi]);
    expect(readAll).toHaveBeenCalledTimes(1);

    await service.list(true);
    expect(readAll).toHaveBeenCalledTimes(2);
  });

  it('reads it again once it is older than the limit', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await service.list();

    vi.spyOn(Date, 'now').mockReturnValue(now + LIST_MAX_AGE_MS + 1);
    await service.list();

    expect(readAll).toHaveBeenCalledTimes(2);
  });

  it('never gives one sign-in the list read for another', async () => {
    await service.list();
    uid = 'efua';
    await service.list();

    expect(readAll).toHaveBeenCalledTimes(2);
  });

  it('puts a member as just read into the kept list, or takes them out once gone', async () => {
    await service.list();

    readOne.mockResolvedValue({ ...esi, surname: 'Owusu', email: 'esi@example.com' });
    await service.get('esi');
    expect((await service.list()).find(({ uid }) => uid === 'esi')?.surname).toBe('Owusu');

    readOne.mockResolvedValue(null);
    await service.get('ama');
    expect((await service.list()).map(({ uid }) => uid)).toEqual(['esi']);
    expect(readAll).toHaveBeenCalledTimes(1);
  });

  it('keeps how the admin left the list, but not for the next sign-in', async () => {
    const view = await service.view();
    view.search.set('ama');

    expect(await service.view()).toBe(view);
    uid = 'efua';
    expect((await service.view()).search()).toBe('');
  });
});

describe('the dashboard counts (FR-3.9, NKB-403)', () => {
  const all = [
    member('a', { status: 'active', stage: 'student', graduationYear: 2027 }),
    member('b', { status: 'active', stage: 'graduate', graduationYear: 2020 }),
    member('c', { status: 'active', stage: 'graduate', graduationYear: 2020 }),
    member('d', { status: 'pending', stage: 'student', graduationYear: 2027 }),
    member('e', { status: 'rejected', graduationYear: 2019 }),
    member('f', { status: 'deactivated', graduationYear: 2018 }),
  ];

  it('counts approved members, students and graduates among them', () => {
    const { members, students, graduates } = summarize(all);

    expect(members).toBe(3);
    expect(students).toBe(1);
    expect(graduates).toBe(2);
  });

  it('counts approved members per graduation year, latest first', () => {
    expect(summarize(all).perYear).toEqual([
      { year: 2027, count: 1 },
      { year: 2020, count: 2 },
    ]);
  });

  it('counts every record by status, adding up to the whole list', () => {
    const { byStatus } = summarize(all);

    expect(byStatus).toEqual({ pending: 1, active: 3, rejected: 1, deactivated: 1 });
    expect(Object.values(byStatus).reduce((a, b) => a + b)).toBe(all.length);
  });

  it('matches what the list shows with the same filters', () => {
    const summary = summarize(all);

    expect(
      filterMembers(all, { ...NO_FILTERS, status: 'active', graduationYear: 2020 }),
    ).toHaveLength(summary.perYear.find(({ year }) => year === 2020)!.count);
  });

  it('gives zeros for no members', () => {
    expect(summarize([])).toEqual({
      members: 0,
      students: 0,
      graduates: 0,
      perYear: [],
      byStatus: { pending: 0, active: 0, rejected: 0, deactivated: 0 },
    });
  });
});
