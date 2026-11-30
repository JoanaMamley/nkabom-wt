import { TestBed } from '@angular/core/testing';

import { Api } from './api';
import { Registrations } from './registrations';

describe('Registrations (NKB-307)', () => {
  const api = { get: vi.fn(), post: vi.fn() };

  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
  });

  it('lists the pending registrations with their times as dates', async () => {
    api.get.mockResolvedValue({
      registrations: [
        {
          uid: 'ama',
          createdAt: '2026-11-02T09:00:00.000Z',
          duplicates: [{ uid: 'ama2', createdAt: '2026-01-05T09:00:00.000Z' }],
        },
      ],
    });

    const [ama] = await TestBed.inject(Registrations).list();

    expect(api.get).toHaveBeenCalledWith('/v1/registrations');
    expect(ama.createdAt).toEqual(new Date('2026-11-02T09:00:00.000Z'));
    expect(ama.duplicates[0].createdAt).toEqual(new Date('2026-01-05T09:00:00.000Z'));
  });

  it('approves and rejects through the Worker, sending a reason only when there is one', async () => {
    const registrations = TestBed.inject(Registrations);
    await registrations.approve('ama');
    await registrations.reject('esi', '  Not an alumna. ');
    await registrations.reject('yaw', '   ');

    expect(api.post).toHaveBeenCalledWith('/v1/registrations/ama/approve');
    expect(api.post).toHaveBeenCalledWith('/v1/registrations/esi/reject', {
      reason: 'Not an alumna.',
    });
    expect(api.post).toHaveBeenCalledWith('/v1/registrations/yaw/reject', {});
  });
});
