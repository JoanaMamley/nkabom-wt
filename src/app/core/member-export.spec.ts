import { TestBed } from '@angular/core/testing';

import { Api, ApiError } from './api';
import { exportFileName, exportRows, MemberExport } from './member-export';
import type { Member } from './members';
import { NOT_CONFIRMED, RECENT_SIGN_IN_REQUIRED, RecentSignIn } from './recent-sign-in';
import { CSV_TYPE, XLSX_TYPE } from './spreadsheet';

const AMA: Member = {
  uid: 'ama',
  firstNames: 'Ama Serwaa',
  surname: 'Mensah',
  dateOfBirth: '1998-03-01',
  stage: 'graduate',
  courseOrOccupation: 'Civil engineer',
  graduationYear: 2020,
  photoPath: 'photos/ama/1.jpg',
  status: 'active',
  createdAt: new Date(2026, 10, 2, 9, 30),
  updatedAt: new Date(2026, 10, 2, 9, 30),
  constitutionVersionId: 'v2',
  constitutionVersion: '2.0',
};
// Esi registered before any constitution was accepted.
const ESI: Member = {
  ...AMA,
  uid: 'esi',
  firstNames: 'Esi',
  stage: 'student',
  status: 'pending',
  constitutionVersionId: undefined,
  constitutionVersion: undefined,
};

/** A Blob's bytes, through FileReader, as jsdom's Blob has no arrayBuffer(). */
function read(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('exportRows', () => {
  it('gives a header, then each member in the order given, with their email if known', () => {
    expect(exportRows([ESI, AMA], { ama: 'ama@example.com' })).toEqual([
      [
        'First names',
        'Surname',
        'Email',
        'Date of birth',
        'Student or working',
        'Course or occupation',
        'Graduation year',
        'Status',
        'Registered',
        'Constitution accepted',
      ],
      [
        'Esi',
        'Mensah',
        null,
        new Date(1998, 2, 1),
        'Student',
        'Civil engineer',
        2020,
        'Pending',
        ESI.createdAt,
        null,
      ],
      [
        'Ama Serwaa',
        'Mensah',
        'ama@example.com',
        new Date(1998, 2, 1),
        'Graduate or working',
        'Civil engineer',
        2020,
        'Active',
        AMA.createdAt,
        '2.0',
      ],
    ]);
  });

  it('never takes an email from what every object has', () => {
    const rows = exportRows([{ ...AMA, uid: 'constructor' }], {});
    expect(rows[1][2]).toBeNull();
  });
});

describe('exportFileName', () => {
  it("names the file with today's date", () => {
    expect(exportFileName('xlsx', new Date(2026, 11, 19, 23, 30))).toBe(
      'nkabom-members-2026-12-19.xlsx',
    );
    expect(exportFileName('csv', new Date(2026, 0, 2))).toBe('nkabom-members-2026-01-02.csv');
  });
});

describe('MemberExport', () => {
  const api = { post: vi.fn() };
  let saved: { blob: Blob; name: string }[];

  beforeEach(() => {
    api.post.mockReset().mockResolvedValue({ emails: { ama: 'ama@example.com' } });
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    saved = [];
    let blob: Blob;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      blob = value as Blob;
      return 'blob:export';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ blob, name: this.download });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const filters = {
    search: ' mensah ',
    status: 'active' as const,
    graduationYear: 2020,
    constitution: 'toAccept' as const,
  };

  it('records the export with the Worker, then saves the file', async () => {
    const name = await TestBed.inject(MemberExport).download([AMA, ESI], 'csv', filters);

    expect(api.post).toHaveBeenCalledWith('/v1/members/export', {
      format: 'csv',
      uids: ['ama', 'esi'],
      // That there was a search, never its text.
      filters: { status: 'active', graduationYear: 2020, constitution: 'toAccept', searched: true },
    });
    expect(name).toMatch(/^nkabom-members-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe(name);
    expect(saved[0].blob.type).toBe(CSV_TYPE);
    const text = new TextDecoder().decode(await read(saved[0].blob));
    expect(text).toContain('Ama Serwaa,Mensah,ama@example.com,1998-03-01,Graduate or working');
    expect(text).toContain('Esi,Mensah,,1998-03-01,Student');
    // The link is gone from the page once used.
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('saves an Excel file', async () => {
    const name = await TestBed.inject(MemberExport).download([AMA], 'xlsx', {
      search: '',
      status: null,
      graduationYear: null,
      constitution: null,
    });

    expect(api.post.mock.calls[0][1]).toMatchObject({
      format: 'xlsx',
      filters: { status: null, graduationYear: null, constitution: null, searched: false },
    });
    expect(name).toMatch(/\.xlsx$/);
    expect(saved[0].blob.type).toBe(XLSX_TYPE);
    // A zip: it starts with a local file header.
    const bytes = new Uint8Array(await read(saved[0].blob));
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it('asks the admin to confirm it is them when the Worker wants a recent sign-in', async () => {
    api.post
      .mockRejectedValueOnce(new ApiError(403, 'Confirm it is you.', RECENT_SIGN_IN_REQUIRED))
      .mockResolvedValue({ emails: {} });
    const recent = TestBed.inject(RecentSignIn);

    const result = TestBed.inject(MemberExport).download([AMA], 'csv', filters);
    await vi.waitFor(() => expect(recent.request()).not.toBeNull());
    recent.request()!.done(true);

    await result;
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(saved).toHaveLength(1);
  });

  it('saves nothing when the admin does not confirm', async () => {
    api.post.mockRejectedValue(new ApiError(403, 'Confirm it is you.', RECENT_SIGN_IN_REQUIRED));
    const recent = TestBed.inject(RecentSignIn);

    const result = TestBed.inject(MemberExport).download([AMA], 'csv', filters);
    await vi.waitFor(() => expect(recent.request()).not.toBeNull());
    recent.request()!.done(false);

    await expect(result).rejects.toMatchObject({ message: NOT_CONFIRMED });
    expect(saved).toEqual([]);
  });

  it('saves nothing when the Worker cannot record the export', async () => {
    api.post.mockRejectedValue(new ApiError(500, 'Something went wrong'));

    await expect(TestBed.inject(MemberExport).download([AMA], 'csv', filters)).rejects.toThrow();
    expect(saved).toEqual([]);
  });
});
