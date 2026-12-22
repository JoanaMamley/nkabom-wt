import { TestBed } from '@angular/core/testing';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { askState, Mentorships, type MyRequest } from './mentorships';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 22).getTime();

function request(mentorUid: string, changes: Partial<MyRequest> = {}): MyRequest {
  return { id: `r-${mentorUid}`, mentorUid, status: 'pending', declinedAt: null, ...changes };
}

describe('askState (FR-5.10, NKB-602)', () => {
  it('lets a member with no requests ask anyone', () => {
    expect(askState([], 'kofi', NOW)).toEqual({ kind: 'open' });
  });

  it('marks the mentor asked, and holds every other while the request waits', () => {
    const requests = [request('kofi')];
    expect(askState(requests, 'kofi', NOW)).toEqual({ kind: 'requested' });
    expect(askState(requests, 'yaa', NOW)).toEqual({ kind: 'busy' });
  });

  it('marks the mentor, and holds every other, once a member has one', () => {
    const requests = [request('kofi', { status: 'accepted' })];
    expect(askState(requests, 'kofi', NOW)).toEqual({ kind: 'mentor' });
    expect(askState(requests, 'yaa', NOW)).toEqual({ kind: 'busy' });
  });

  it('waits 30 days after a decline before the same mentor can be asked again', () => {
    const declinedAt = new Date(NOW - 10 * DAY_MS);
    const requests = [request('kofi', { status: 'declined', declinedAt })];

    expect(askState(requests, 'kofi', NOW)).toEqual({
      kind: 'declined',
      askAgainFrom: new Date(declinedAt.getTime() + 30 * DAY_MS),
    });
    expect(askState(requests, 'yaa', NOW)).toEqual({ kind: 'open' });
    expect(askState(requests, 'kofi', NOW + 21 * DAY_MS)).toEqual({ kind: 'open' });
  });

  it('lets a member ask again after a mentorship ended or a request was cancelled', () => {
    const requests = [
      request('kofi', { status: 'ended' }),
      request('yaa', { status: 'cancelled' }),
    ];
    expect(askState(requests, 'kofi', NOW)).toEqual({ kind: 'open' });
    expect(askState(requests, 'yaa', NOW)).toEqual({ kind: 'open' });
  });
});

describe('Mentorships', () => {
  const api = { post: vi.fn() };

  beforeEach(() => {
    api.post.mockReset();
    TestBed.configureTestingModule({
      providers: [
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: 'ama' }) } },
        { provide: Api, useValue: api },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
      ],
    });
  });

  it('sends a request to the Worker and gives it back as pending', async () => {
    api.post.mockResolvedValue({ id: 'm1', status: 'pending' });

    const sent = await TestBed.inject(Mentorships).request('kofi', 'Could you guide me?');

    expect(api.post).toHaveBeenCalledWith('/v1/mentorships', {
      mentorUid: 'kofi',
      message: 'Could you guide me?',
    });
    expect(sent).toEqual({ id: 'm1', mentorUid: 'kofi', status: 'pending', declinedAt: null });
  });
});
