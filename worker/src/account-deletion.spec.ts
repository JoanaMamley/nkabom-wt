import { env as bindings } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCOUNT_COLLECTIONS } from './account-deletion';
import type { Env } from './env';
import { FakeFirestore } from './fake-firestore';
import worker from './index';
import { RECENT_SIGN_IN_MINUTES } from './roles';
import { emulatorEnv, signedIn } from './test-helpers';

// The local PHOTOS namespace from wrangler.jsonc.
const { PHOTOS } = bindings as unknown as Env;
const env = emulatorEnv({ PHOTOS, EMAIL_PROVIDER: 'log' });

const PHOTO = 'photos/ama/0f8fad5b-d9cb-469f-a165-70867728950e.jpg';

let firestore: FakeFirestore;
/** The Firebase Auth accounts, as the Auth emulator would hold them. */
let accounts: Set<string>;
let log: ReturnType<typeof vi.spyOn>;

// Kofi is an admin, Efua a Primary Admin, and Ama an approved member with a photo and records.
beforeEach(async () => {
  firestore = new FakeFirestore();
  accounts = new Set(['kofi', 'efua', 'ama', 'esi']);
  firestore.docs.set('users/kofi', { role: 'admin', email: 'kofi@example.com', name: 'Kofi' });
  firestore.docs.set('users/efua', { role: 'primaryAdmin', email: 'efua@example.com' });
  firestore.docs.set('users/ama', { role: 'member', email: 'ama@example.com' });
  firestore.docs.set('users/esi', { role: 'member', email: 'esi@example.com' });
  firestore.docs.set('members/ama', {
    firstNames: 'Ama Serwaa',
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    photoPath: PHOTO,
    status: 'active',
  });
  firestore.docs.set('directory/ama', { firstNames: 'Ama Serwaa' });
  firestore.docs.set('directoryIndex/all', {
    ama: { firstNames: 'Ama Serwaa' },
    esi: { firstNames: 'Esi' },
  });
  firestore.docs.set('sessions/ama', { signIns: {} });
  // Ama asked Esi to be her mentor, and Kofi asked Ama; Esi's request to Kofi is not Ama's.
  firestore.docs.set('mentorships/m1', { menteeUid: 'ama', mentorUid: 'esi', status: 'pending' });
  firestore.docs.set('mentorships/m2', { menteeUid: 'kofi', mentorUid: 'ama', status: 'accepted' });
  firestore.docs.set('mentorships/m3', { menteeUid: 'esi', mentorUid: 'kofi', status: 'pending' });
  firestore.docs.set('emailVerifications/ama', { count: 1 });
  firestore.docs.set('passwordResets/ama', { count: 1 });
  await PHOTOS.put(PHOTO, 'photo');
  await PHOTOS.put('photos/esi/0f8fad5b-d9cb-469f-a165-70867728950e.jpg', 'photo');
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (url.endsWith('accounts:lookup')) {
      const uid = (body['localId'] as string[])[0];
      return Response.json(accounts.has(uid) ? { users: [{ localId: uid }] } : {});
    }
    if (url.endsWith('accounts:delete')) {
      return accounts.delete(body['localId'] as string)
        ? Response.json({})
        : Response.json({ error: { message: 'USER_NOT_FOUND' } }, { status: 400 });
    }
    if (firestore.handles(url)) {
      return firestore.handle(url, init);
    }
    return new Response('unexpected request', { status: 500 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

// Each account's own email, as its ID token carries it, and an admin's role and name.
const CLAIMS: Record<string, Record<string, unknown>> = {
  kofi: { role: 'admin', name: 'Kofi', email: 'kofi@example.com' },
  efua: { role: 'primaryAdmin', email: 'efua@example.com' },
  ama: { email: 'ama@example.com' },
  esi: { email: 'esi@example.com' },
};

function send(method: string, path: string, uid: string | null, extra = {}) {
  const request = new Request(`https://api.test${path}`, {
    method,
    headers: uid ? signedIn(uid, { ...CLAIMS[uid], ...extra }) : {},
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

const ask = (uid: string | null = 'ama') => send('POST', '/v1/account/deletion-request', uid);
const cancel = (uid = 'ama') => send('DELETE', '/v1/account/deletion-request', uid);
const list = (uid = 'kofi') => send('GET', '/v1/deletion-requests', uid);
const complete = (member = 'ama', uid = 'kofi', extra = {}) =>
  send('POST', `/v1/deletion-requests/${member}/complete`, uid, extra);

/** Signed in just over 15 minutes ago, so a recent sign-in is asked for. */
const longAgo = { auth_time: Math.floor(Date.now() / 1000) - RECENT_SIGN_IN_MINUTES * 60 - 5 };

function auditEntries() {
  return firestore.auditLog().map(([, entry]) => entry);
}

describe('POST /v1/account/deletion-request (FR-2.8, NKB-309)', () => {
  it('records the member’s request, with their email, and changes nothing else', async () => {
    const response = await ask();

    expect(response.status).toBe(201);
    expect(firestore.docs.get('deletionRequests/ama')).toEqual({
      status: 'requested',
      email: 'ama@example.com',
      requestedAt: firestore.now,
    });
    expect(firestore.docs.has('members/ama')).toBe(true);
    expect(accounts.has('ama')).toBe(true);
  });

  it('changes nothing when asked again', async () => {
    await ask();
    firestore.now = new Date('2026-12-01T00:00:00Z');

    expect((await ask()).status).toBe(200);
    expect(firestore.docs.get('deletionRequests/ama')).toMatchObject({
      requestedAt: new Date('2026-10-23T10:00:00.000Z'),
    });
  });

  it('keeps the first time when asked twice at once', async () => {
    const [first, second] = await Promise.all([ask(), ask()]);

    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(firestore.docs.get('deletionRequests/ama')).toMatchObject({
      requestedAt: firestore.now,
    });
  });

  it('takes a request from an account of any status, or none', async () => {
    firestore.docs.set('members/ama', { ...firestore.docs.get('members/ama'), status: 'rejected' });
    expect((await ask('ama')).status).toBe(201);
    // Esi has no profile.
    expect((await ask('esi')).status).toBe(201);
  });

  it('refuses an admin, whose account is the Primary Admin’s to delete', async () => {
    expect((await ask('kofi')).status).toBe(403);
    expect(firestore.docs.has('deletionRequests/kofi')).toBe(false);
  });

  it('needs a sign-in', async () => {
    expect((await ask(null)).status).toBe(401);
  });
});

describe('DELETE /v1/account/deletion-request', () => {
  it('cancels the request, keeping everything', async () => {
    await ask();

    expect((await cancel()).status).toBe(204);
    expect(firestore.docs.has('deletionRequests/ama')).toBe(false);
    expect(firestore.docs.has('members/ama')).toBe(true);
  });
});

describe('GET /v1/deletion-requests', () => {
  it('lists the requests oldest first, with the name where there is a profile', async () => {
    firestore.now = new Date('2026-11-02T00:00:00Z');
    await ask('esi');
    firestore.now = new Date('2026-11-03T00:00:00Z');
    await ask('ama');

    const response = await list();
    expect(await response.json()).toEqual({
      requests: [
        {
          uid: 'esi',
          email: 'esi@example.com',
          name: null,
          status: null,
          requestedAt: '2026-11-02T00:00:00.000Z',
        },
        {
          uid: 'ama',
          email: 'ama@example.com',
          name: 'Ama Serwaa Mensah',
          status: 'active',
          requestedAt: '2026-11-03T00:00:00.000Z',
        },
      ],
    });
  });

  it('is for admins only', async () => {
    expect((await list('ama')).status).toBe(403);
  });
});

describe('POST /v1/deletion-requests/{uid}/complete', () => {
  it('deletes the login, every record and the photos, keeping only an audit entry', async () => {
    await ask();

    const response = await complete();

    expect(await response.json()).toEqual({ uid: 'ama', deleted: true, emailed: true });
    expect(accounts.has('ama')).toBe(false);
    for (const collection of ACCOUNT_COLLECTIONS) {
      expect(firestore.docs.has(`${collection}/ama`)).toBe(false);
    }
    // Ama's mentorship requests, sent and received, but not others' (NKB-602).
    expect(firestore.docs.has('mentorships/m1')).toBe(false);
    expect(firestore.docs.has('mentorships/m2')).toBe(false);
    expect(firestore.docs.has('mentorships/m3')).toBe(true);
    // Out of the directory index too, leaving the other members in it (NKB-601).
    expect(firestore.docs.get('directoryIndex/all')).toEqual({ esi: { firstNames: 'Esi' } });
    expect(await PHOTOS.get(PHOTO)).toBeNull();
    // Another member's photo stays.
    expect(await PHOTOS.get('photos/esi/0f8fad5b-d9cb-469f-a165-70867728950e.jpg')).not.toBeNull();
    // No personal data in what remains.
    const remaining = JSON.stringify([...firestore.docs.values()]);
    expect(remaining).not.toContain('Mensah');
    expect(remaining).not.toContain('ama@example.com');
    expect(auditEntries()).toMatchObject([
      {
        actor: { uid: 'kofi' },
        action: 'member.delete',
        target: { type: 'member', id: 'ama' },
        details: null,
      },
    ]);
  });

  it('leaves no name or email in the log, even after an approval recorded earlier', async () => {
    // A complete profile, as approval copies some of it to the directory.
    firestore.docs.set('members/ama', {
      ...firestore.docs.get('members/ama'),
      stage: 'graduate',
      courseOrOccupation: 'Civil engineer',
      graduationYear: 2020,
      status: 'pending',
    });
    expect((await send('POST', '/v1/registrations/ama/approve', 'kofi')).status).toBe(200);
    await ask();

    await complete();

    const log = JSON.stringify(auditEntries());
    expect(auditEntries().map((entry) => entry['action'])).toEqual([
      'registration.approve',
      'member.delete',
    ]);
    for (const personal of ['Ama', 'Mensah', 'ama@example.com', '1998-03-01']) {
      expect(log).not.toContain(personal);
    }
  });

  it('emails the member that it is done', async () => {
    await ask();
    await complete();

    const sent = (log.mock.calls as [string, { to: string; subject: string }?, string?][]).filter(
      ([message]) => message.includes('Email'),
    );
    expect(sent.map(([, email]) => email)).toEqual([
      { to: 'ama@example.com', subject: 'Your Nkabom account has been deleted' },
    ]);
    expect(sent[0][2]).toContain('Hello Ama,');
  });

  it('needs a recent sign-in, as it cannot be undone (NKB-213)', async () => {
    await ask();

    const response = await complete('ama', 'kofi', longAgo);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'recent-sign-in-required' });
    expect(accounts.has('ama')).toBe(true);
  });

  it('refuses without a request, so nothing is deleted that was not asked for', async () => {
    expect((await complete('esi')).status).toBe(404);
    expect((await complete('not%2Fa%2Fuid')).status).toBe(404);
    expect(accounts.has('esi')).toBe(true);
  });

  it('refuses an admin account, even with a request', async () => {
    firestore.docs.set('deletionRequests/efua', { status: 'requested', email: null });

    expect((await complete('efua')).status).toBe(403);
    expect(accounts.has('efua')).toBe(true);
  });

  it('can be finished after a failure part way, as deleting what is gone succeeds', async () => {
    await ask();
    accounts.delete('ama');

    expect((await complete()).status).toBe(200);
    expect(firestore.docs.has('members/ama')).toBe(false);
  });

  it('is for admins only', async () => {
    await ask();
    expect((await complete('ama', 'esi')).status).toBe(403);
    expect(accounts.has('ama')).toBe(true);
  });
});
