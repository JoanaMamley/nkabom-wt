import { TestBed } from '@angular/core/testing';

import { AccountDeletion } from './account-deletion';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';

describe('AccountDeletion (NKB-309)', () => {
  const api = { get: vi.fn(), post: vi.fn(), delete: vi.fn() };

  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.delete.mockReset().mockResolvedValue({});
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: api },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
      ],
    });
  });

  it('asks and cancels through the Worker', async () => {
    api.post.mockResolvedValue({ requestedAt: '2026-11-30T10:00:00.000Z' });
    const deletion = TestBed.inject(AccountDeletion);

    expect(await deletion.request()).toEqual(new Date('2026-11-30T10:00:00.000Z'));
    await deletion.cancel();

    expect(api.post).toHaveBeenCalledWith('/v1/account/deletion-request');
    expect(api.delete).toHaveBeenCalledWith('/v1/account/deletion-request');
  });

  it('lists the requests with their times as dates, and carries one out', async () => {
    api.get.mockResolvedValue({
      requests: [{ uid: 'ama', requestedAt: '2026-11-02T00:00:00.000Z' }],
    });
    api.post.mockResolvedValue({ uid: 'ama', deleted: true, emailed: true });
    const deletion = TestBed.inject(AccountDeletion);

    expect((await deletion.list())[0].requestedAt).toEqual(new Date('2026-11-02T00:00:00.000Z'));
    await deletion.complete('ama');
    expect(api.post).toHaveBeenCalledWith('/v1/deletion-requests/ama/complete');
  });
});
