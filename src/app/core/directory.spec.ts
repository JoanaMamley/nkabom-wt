import { TestBed } from '@angular/core/testing';

import { Accounts } from './accounts';
import { Api } from './api';
import {
  Directory,
  filterMentors,
  type Mentor,
  type MentorFilters,
  sortMentors,
  toMentors,
} from './directory';
import { FIRESTORE_LOADER } from './firebase';
import { LIST_MAX_AGE_MS } from './members';

function mentor(uid: string, changes: Partial<Mentor> = {}): Mentor {
  return {
    uid,
    firstNames: 'Ama',
    surname: 'Mensah',
    photoPath: `photos/${uid}/1.jpg`,
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    ...changes,
  };
}

const NO_FILTERS: MentorFilters = { search: '', field: '', graduationYear: null };

describe('the mentor directory (NKB-601)', () => {
  describe('toMentors', () => {
    it('takes only the FR-5.2 fields of each entry, with its user ID', () => {
      const mentors = toMentors({
        ama: {
          firstNames: 'Ama',
          surname: 'Mensah',
          photoPath: 'photos/ama/1.jpg',
          courseOrOccupation: 'Nursing',
          graduationYear: 2024,
          // Never stored there, and never shown if it were.
          dateOfBirth: '1998-03-01',
          email: 'ama@example.com',
        },
      });

      expect(mentors).toEqual([
        {
          uid: 'ama',
          firstNames: 'Ama',
          surname: 'Mensah',
          photoPath: 'photos/ama/1.jpg',
          courseOrOccupation: 'Nursing',
          graduationYear: 2024,
        },
      ]);
    });

    it('leaves out an entry missing a field, and shows one without a photo', () => {
      expect(toMentors({ kofi: { firstNames: 'Kofi' }, esi: null })).toEqual([]);
      expect(toMentors({ _builtAt: { toDate: () => new Date() } })).toEqual([]);
      expect(
        toMentors({
          ama: { firstNames: 'Ama', surname: 'M', courseOrOccupation: 'X', graduationYear: 2020 },
        })[0].photoPath,
      ).toBe('');
    });
  });

  describe('filterMentors (FR-5.3)', () => {
    const ama = mentor('ama', { firstNames: 'Ama Serwaa', courseOrOccupation: 'Nursing' });
    const kofi = mentor('kofi', {
      firstNames: 'Kofi',
      surname: 'Owusu',
      courseOrOccupation: 'Registered nurse',
      graduationYear: 2015,
    });
    const esi = mentor('esi', {
      firstNames: 'Esi',
      surname: 'Bénéwaa',
      courseOrOccupation: 'Software engineer',
    });
    const all = [ama, kofi, esi];

    it('finds everyone without a search or filter', () => {
      expect(filterMentors(all, NO_FILTERS)).toEqual(all);
    });

    it('searches by any part of the name, in either order, ignoring accents', () => {
      expect(filterMentors(all, { ...NO_FILTERS, search: 'serwaa' })).toEqual([ama]);
      expect(filterMentors(all, { ...NO_FILTERS, search: 'owusu kofi' })).toEqual([kofi]);
      expect(filterMentors(all, { ...NO_FILTERS, search: 'benewaa' })).toEqual([esi]);
    });

    it('filters by any part of the course or occupation, ignoring case', () => {
      expect(filterMentors(all, { ...NO_FILTERS, field: 'NURS' })).toEqual([ama, kofi]);
      expect(filterMentors(all, { ...NO_FILTERS, field: 'software eng' })).toEqual([esi]);
    });

    it('filters by graduation year, combined with the others', () => {
      expect(filterMentors(all, { ...NO_FILTERS, graduationYear: 2015 })).toEqual([kofi]);
      expect(filterMentors(all, { search: 'ama', field: 'nurs', graduationYear: 2015 })).toEqual(
        [],
      );
    });
  });

  it('sorts by surname, then first names', () => {
    const sorted = sortMentors([
      mentor('a', { firstNames: 'Kofi', surname: 'Owusu' }),
      mentor('b', { firstNames: 'Yaa', surname: 'asante' }),
      mentor('c', { firstNames: 'Abena', surname: 'Owusu' }),
    ]);
    expect(sorted.map(({ uid }) => uid)).toEqual(['b', 'c', 'a']);
  });
});

describe('Directory', () => {
  let uid = 'ama';
  let service: Directory;
  let readIndex: ReturnType<typeof vi.fn>;
  const api = { post: vi.fn() };
  const ama = mentor('ama');

  beforeEach(() => {
    uid = 'ama';
    api.post.mockReset();
    TestBed.configureTestingModule({
      providers: [
        { provide: Accounts, useValue: { currentUser: async () => (uid ? { uid } : null) } },
        { provide: Api, useValue: api },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
      ],
    });
    service = TestBed.inject(Directory);
    // The Firestore read itself, which needs the SDK.
    readIndex = vi.fn(async () => [ama]);
    (service as unknown as Record<string, unknown>)['readIndex'] = readIndex;
  });

  afterEach(() => vi.restoreAllMocks());

  it('reads the directory once for a few minutes, and again when fresh is asked for', async () => {
    await service.list();
    expect(await service.list()).toEqual([ama]);
    expect(readIndex).toHaveBeenCalledTimes(1);

    await service.list(true);
    expect(readIndex).toHaveBeenCalledTimes(2);
  });

  it('reads it again once it is older than the limit', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await service.list();

    vi.spyOn(Date, 'now').mockReturnValue(now + LIST_MAX_AGE_MS + 1);
    await service.list();

    expect(readIndex).toHaveBeenCalledTimes(2);
  });

  it('never gives one sign-in the directory read for another', async () => {
    await service.list();
    uid = 'kofi';
    await service.list();

    expect(readIndex).toHaveBeenCalledTimes(2);
  });

  it('asks the Worker for photo links in one call', async () => {
    api.post.mockResolvedValue({ urls: { kofi: 'https://worker.test/k' }, expiresIn: 600 });

    expect(await service.photoUrls(['kofi', 'esi'])).toEqual({ kofi: 'https://worker.test/k' });
    expect(api.post).toHaveBeenCalledWith('/v1/directory/photo-urls', { uids: ['kofi', 'esi'] });
  });
});
