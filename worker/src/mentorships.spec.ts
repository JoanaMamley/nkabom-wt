import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeFirestore } from './fake-firestore';
import worker from './index';
import { MAX_MENTORSHIP_MESSAGE } from './model';
import { emulatorEnv, mockEmulators, signedIn } from './test-helpers';

const env = emulatorEnv();
const DAY_MS = 24 * 60 * 60 * 1000;
let firestore: FakeFirestore;

// Ama, Kofi and Yaa are approved members, with directory entries; Esi is pending and Efua an
// admin, so neither has one.
beforeEach(() => {
  firestore = mockEmulators().firestore;
  for (const uid of ['ama', 'kofi', 'yaa', 'esi']) {
    firestore.docs.set(`users/${uid}`, { role: 'member' });
  }
  firestore.docs.set('users/efua', { role: 'admin' });
  for (const uid of ['ama', 'kofi', 'yaa']) {
    firestore.docs.set(`directory/${uid}`, { firstNames: uid });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

function ask(body: unknown, uid: string | null = 'ama') {
  const request = new Request('https://api.test/v1/mentorships', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(uid ? signedIn(uid) : {}) },
    body: JSON.stringify(body),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

/** The mentorship documents, without their IDs. */
function mentorships() {
  return [...firestore.docs].filter(([path]) => path.startsWith('mentorships/')).map(([, m]) => m);
}

function seed(id: string, fields: Record<string, unknown>) {
  firestore.docs.set(`mentorships/${id}`, {
    message: 'Hello',
    requestedAt: firestore.now,
    ...fields,
  });
}

describe('POST /v1/mentorships (NKB-602)', () => {
  it('records a pending request from the caller, with the message trimmed', async () => {
    const response = await ask({ mentorUid: 'kofi', message: '  Could you guide me?  ' });

    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    expect(firestore.docs.get(`mentorships/${id}`)).toEqual({
      menteeUid: 'ama',
      mentorUid: 'kofi',
      message: 'Could you guide me?',
      status: 'pending',
      requestedAt: firestore.now,
    });
  });

  it('lets a mentor have many mentees', async () => {
    seed('m1', { menteeUid: 'yaa', mentorUid: 'kofi', status: 'accepted' });

    expect((await ask({ mentorUid: 'kofi', message: 'Hi' })).status).toBe(201);
  });

  it('allows one request waiting at a time (FR-5.10)', async () => {
    seed('m1', { menteeUid: 'ama', mentorUid: 'yaa', status: 'pending' });

    const response = await ask({ mentorUid: 'kofi', message: 'Hi' });

    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toContain(
      'already have a request',
    );
    expect(mentorships()).toHaveLength(1);
  });

  it('refuses a mentee who already has a mentor', async () => {
    seed('m1', { menteeUid: 'ama', mentorUid: 'yaa', status: 'accepted' });

    const response = await ask({ mentorUid: 'kofi', message: 'Hi' });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'You already have a mentor' });
  });

  it('refuses asking the same member twice', async () => {
    seed('m1', { menteeUid: 'ama', mentorUid: 'kofi', status: 'pending' });

    const response = await ask({ mentorUid: 'kofi', message: 'Hi' });

    expect(await response.json()).toEqual({ error: 'You have already asked this member' });
  });

  it('refuses asking a member who has asked you, or whose mentor you are', async () => {
    for (const status of ['pending', 'accepted']) {
      seed('m1', { menteeUid: 'kofi', mentorUid: 'ama', status });

      expect((await ask({ mentorUid: 'kofi', message: 'Hi' })).status).toBe(409);
    }
  });

  it('lets a member ask again once a request ended, was cancelled or was declined', async () => {
    seed('m1', { menteeUid: 'ama', mentorUid: 'yaa', status: 'ended' });
    seed('m2', { menteeUid: 'ama', mentorUid: 'yaa', status: 'cancelled' });
    seed('m3', {
      menteeUid: 'ama',
      mentorUid: 'kofi',
      status: 'declined',
      declinedAt: new Date(Date.now() - 31 * DAY_MS),
    });

    expect((await ask({ mentorUid: 'kofi', message: 'Hi again' })).status).toBe(201);
  });

  it('makes a member wait 30 days after a decline to ask the same mentor again', async () => {
    const declinedAt = new Date(Date.now() - 29 * DAY_MS);
    seed('m1', { menteeUid: 'ama', mentorUid: 'kofi', status: 'declined', declinedAt });

    const response = await ask({ mentorUid: 'kofi', message: 'Hi again' });
    const result = (await response.json()) as { error: string; code: string };

    expect(response.status).toBe(409);
    expect(result.code).toBe('declined-recently');
    const from = new Date(declinedAt.getTime() + 30 * DAY_MS).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(result.error).toBe(
      `This member declined your last request. You can ask them again from ${from}.`,
    );
    // Another mentor may be asked meanwhile.
    expect((await ask({ mentorUid: 'yaa', message: 'Hi' })).status).toBe(201);
  });

  it('is only for approved members', async () => {
    expect((await ask({ mentorUid: 'kofi', message: 'Hi' }, 'esi')).status).toBe(403);
    expect((await ask({ mentorUid: 'kofi', message: 'Hi' }, 'efua')).status).toBe(403);
    expect((await ask({ mentorUid: 'kofi', message: 'Hi' }, null)).status).toBe(401);
    expect(mentorships()).toEqual([]);
  });

  it('only asks members in the directory', async () => {
    expect((await ask({ mentorUid: 'esi', message: 'Hi' })).status).toBe(404);
  });

  it.each([
    ['no mentor', { message: 'Hi' }],
    ['a mentor ID that is not one', { mentorUid: '../users/kofi', message: 'Hi' }],
    ['yourself', { mentorUid: 'ama', message: 'Hi' }],
    ['no message', { mentorUid: 'kofi' }],
    ['a blank message', { mentorUid: 'kofi', message: '   ' }],
    ['a long message', { mentorUid: 'kofi', message: 'x'.repeat(MAX_MENTORSHIP_MESSAGE + 1) }],
    ['a topic', { mentorUid: 'kofi', message: 'Hi', topic: 'Careers' }],
  ])('refuses %s', async (_case, body) => {
    expect((await ask(body)).status).toBe(400);
  });

  it('accepts a message of exactly the longest length', async () => {
    const message = 'x'.repeat(MAX_MENTORSHIP_MESSAGE);
    expect((await ask({ mentorUid: 'kofi', message })).status).toBe(201);
  });
});
