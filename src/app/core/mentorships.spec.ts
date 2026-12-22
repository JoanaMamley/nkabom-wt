import { TestBed } from '@angular/core/testing';

import { Accounts } from './accounts';
import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { askState, Mentorships, type MyRequest, toMentorship } from './mentorships';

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

  it('accepts or declines a request, sending the note only when there is one', async () => {
    api.post.mockResolvedValue({ id: 'm1', status: 'accepted' });
    const service = TestBed.inject(Mentorships);

    await service.respond('m1', true, '  Happy to help.  ');
    await service.respond('m2', false, '   ');

    expect(api.post).toHaveBeenCalledWith('/v1/mentorships/m1/accept', { note: 'Happy to help.' });
    expect(api.post).toHaveBeenCalledWith('/v1/mentorships/m2/decline', {});
  });
});

describe('toMentorship', () => {
  it('reads a request, with its answer and note', () => {
    const at = (date: Date) => ({ toDate: () => date });
    const requestedAt = new Date(2026, 11, 1);
    const respondedAt = new Date(2026, 11, 2);

    expect(
      toMentorship('m1', {
        menteeUid: 'ama',
        mentorUid: 'kofi',
        message: 'Hi',
        status: 'declined',
        requestedAt: at(requestedAt),
        respondedAt: at(respondedAt),
        declinedAt: at(respondedAt),
        responseNote: 'Not now',
      }),
    ).toEqual({
      id: 'm1',
      menteeUid: 'ama',
      mentorUid: 'kofi',
      message: 'Hi',
      status: 'declined',
      requestedAt,
      respondedAt,
      declinedAt: respondedAt,
      responseNote: 'Not now',
    });
  });

  it('reads a request not yet answered', () => {
    expect(
      toMentorship('m1', { menteeUid: 'ama', mentorUid: 'kofi', message: 'Hi', status: 'pending' }),
    ).toMatchObject({ respondedAt: null, declinedAt: null, responseNote: '' });
  });
});
