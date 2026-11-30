import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FakeFirestore } from './fake-firestore';
import worker from './index';
import { fullName } from './registrations';
import { emulatorEnv, mockEmulators, signedIn } from './test-helpers';

const env = emulatorEnv({ EMAIL_PROVIDER: 'log' });

const AMA = {
  firstNames: 'Ama Serwaa',
  surname: 'Mensah',
  dateOfBirth: '1998-03-01',
  stage: 'graduate',
  courseOrOccupation: 'Civil engineer',
  graduationYear: 2020,
  photoPath: 'photos/ama/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
  status: 'pending',
  createdAt: new Date('2026-11-02T09:00:00Z'),
  updatedAt: new Date('2026-11-02T09:00:00Z'),
};

let firestore: FakeFirestore;
let fetch: ReturnType<typeof mockEmulators>['fetch'];
let log: ReturnType<typeof vi.spyOn>;

// Kofi is an admin. Ama and Esi have registered and are pending; Abena is an active member.
beforeEach(() => {
  ({ firestore, fetch } = mockEmulators());
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  firestore.docs.set('users/kofi', { role: 'admin', email: 'kofi@example.com' });
  for (const uid of ['ama', 'esi', 'abena']) {
    firestore.docs.set(`users/${uid}`, { role: 'member', email: `${uid}@example.com` });
  }
  firestore.docs.set('members/ama', { ...AMA });
  firestore.docs.set('members/esi', {
    ...AMA,
    firstNames: 'Esi',
    surname: 'Owusu',
    dateOfBirth: '2001-07-15',
    createdAt: new Date('2026-11-01T09:00:00Z'),
  });
  firestore.docs.set('members/abena', {
    ...AMA,
    firstNames: 'Abena',
    surname: 'Boateng',
    status: 'active',
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function send(method: string, path: string, body?: unknown, uid: string | null = 'kofi') {
  const extra = uid === 'kofi' ? { role: 'admin' } : {};
  const request = new Request(`https://api.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(uid ? signedIn(uid, extra) : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

const list = (uid?: string | null) => send('GET', '/v1/registrations', undefined, uid);
const approve = (member: string, uid?: string | null) =>
  send('POST', `/v1/registrations/${member}/approve`, {}, uid);
const reject = (member: string, body: unknown = {}, uid?: string | null) =>
  send('POST', `/v1/registrations/${member}/reject`, body, uid);

interface Listed {
  uid: string;
  email: string;
  duplicates: { uid: string; firstNames: string; surname: string; status: string }[];
}

async function listed(): Promise<Listed[]> {
  const response = await list();
  expect(response.status).toBe(200);
  return ((await response.json()) as { registrations: Listed[] }).registrations;
}

/** The emails written to the log, as the log provider writes them. */
function emails() {
  return (log.mock.calls as [string, { to: string; subject: string }?, string?][])
    .filter(([message]) => message.includes('Email'))
    .map(([, email, text]) => ({ to: email?.to, subject: email?.subject, text }));
}

function auditEntries() {
  return [...firestore.docs]
    .filter(([path]) => path.startsWith('auditLog/'))
    .map(([, entry]) => entry);
}

describe('GET /v1/registrations (FR-2.9)', () => {
  it('lists the pending registrations oldest first, with their email, and no one else', async () => {
    const registrations = await listed();

    expect(registrations.map(({ uid }) => uid)).toEqual(['esi', 'ama']);
    expect(registrations[1]).toMatchObject({
      uid: 'ama',
      email: 'ama@example.com',
      firstNames: 'Ama Serwaa',
      dateOfBirth: '1998-03-01',
      photoPath: AMA.photoPath,
      duplicates: [],
    });
  });

  it('warns of another profile with the same name and date of birth (FR-2.6, NKB-305)', async () => {
    firestore.docs.set('members/ama2', {
      ...AMA,
      firstNames: 'ama  SERWAA',
      surname: 'Mensah ',
      status: 'active',
    });

    const ama = (await listed()).find(({ uid }) => uid === 'ama')!;

    expect(ama.duplicates).toMatchObject([
      { uid: 'ama2', firstNames: 'ama  SERWAA', status: 'active' },
    ]);
  });

  it('warns both of two pending registrations that match each other', async () => {
    firestore.docs.set('members/ama2', { ...AMA });

    const registrations = await listed();

    expect(
      registrations.find(({ uid }) => uid === 'ama')!.duplicates.map(({ uid }) => uid),
    ).toEqual(['ama2']);
    expect(
      registrations.find(({ uid }) => uid === 'ama2')!.duplicates.map(({ uid }) => uid),
    ).toEqual(['ama']);
  });

  it('does not warn of the same name with another birthday, or another name on the same day', async () => {
    firestore.docs.set('members/x', { ...AMA, dateOfBirth: '1998-03-02', status: 'active' });
    firestore.docs.set('members/y', { ...AMA, surname: 'Owusu', status: 'active' });

    expect((await listed()).find(({ uid }) => uid === 'ama')!.duplicates).toEqual([]);
  });

  it('stays well within the Worker’s 50 outgoing requests with many waiting', async () => {
    // 70 pending, each with its own birthday, and one matching an approved member.
    for (let i = 0; i < 70; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      const month = String(Math.floor(i / 28) + 1).padStart(2, '0');
      firestore.docs.set(`members/m${i}`, {
        ...AMA,
        firstNames: `Member${i}`,
        dateOfBirth: `1990-${month}-${day}`,
      });
      firestore.docs.set(`users/m${i}`, { role: 'member', email: `m${i}@example.com` });
    }
    firestore.docs.set('members/twin', {
      ...AMA,
      firstNames: 'Member69',
      status: 'active',
      dateOfBirth: '1990-03-14',
    });
    fetch.mockClear();

    const registrations = await listed();

    expect(registrations).toHaveLength(72);
    expect(fetch.mock.calls.length).toBeLessThan(15);
    expect(registrations.find(({ uid }) => uid === 'm69')!).toMatchObject({
      email: 'm69@example.com',
      duplicates: [{ uid: 'twin' }],
    });
  });

  it('is for admins only', async () => {
    expect((await list('ama')).status).toBe(403);
    expect((await list(null)).status).toBe(401);
  });
});

describe('fullName', () => {
  it('ignores case, accents and extra spaces', () => {
    expect(fullName({ firstNames: ' Adwoa  Ámà ', surname: 'Mensah' })).toBe(
      fullName({ firstNames: 'adwoa ama', surname: 'MENSAH' }),
    );
  });
});

describe('POST /v1/registrations/{uid}/approve (FR-2.9, NKB-307)', () => {
  it('makes the member active and lists them, with an audit entry, in one commit', async () => {
    const response = await approve('ama');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uid: 'ama', status: 'active', emailed: true });
    expect(firestore.docs.get('members/ama')).toMatchObject({
      status: 'active',
      approvedAt: firestore.now,
      updatedAt: firestore.now,
    });
    expect(firestore.docs.get('directory/ama')).toMatchObject({ firstNames: 'Ama Serwaa' });
    expect(auditEntries()).toMatchObject([
      {
        actor: { uid: 'kofi' },
        action: 'registration.approve',
        target: { type: 'member', id: 'ama' },
        details: { name: 'Ama Serwaa Mensah' },
      },
    ]);
    expect(firestore.dataCommits).toHaveLength(1);
  });

  it('emails the member that they are approved', async () => {
    await approve('ama');

    expect(emails()).toMatchObject([{ to: 'ama@example.com', subject: 'Welcome to Nkabom' }]);
    expect(emails()[0].text).toContain('Hello Ama,');
  });

  it('still approves a genuine second person with the same name and birthday (NKB-305)', async () => {
    firestore.docs.set('members/ama2', { ...AMA, status: 'active' });

    expect((await approve('ama')).status).toBe(200);
    expect(firestore.docs.get('members/ama')).toMatchObject({ status: 'active' });
  });

  it('says so when the email could not be sent, keeping the approval', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await worker.fetch(
      new Request('https://api.test/v1/registrations/ama/approve', {
        method: 'POST',
        headers: signedIn('kofi', { role: 'admin' }),
      }) as Request<unknown, IncomingRequestCfProperties>,
      { ...env, EMAIL_PROVIDER: 'brevo' },
    );

    expect(await response.json()).toMatchObject({ status: 'active', emailed: false });
    expect(firestore.docs.get('members/ama')).toMatchObject({ status: 'active' });
  });

  it('refuses a registration already decided, so the first decision stands', async () => {
    await approve('ama');

    expect((await approve('ama')).status).toBe(409);
    expect((await reject('ama')).status).toBe(409);
    expect(firestore.docs.get('members/ama')).toMatchObject({ status: 'active' });
    expect(auditEntries()).toHaveLength(1);
  });

  it('refuses an unknown member', async () => {
    expect((await approve('nobody')).status).toBe(404);
    expect((await approve('not%2Fa%2Fuid')).status).toBe(404);
  });

  it('is for admins only', async () => {
    expect((await approve('esi', 'ama')).status).toBe(403);
    expect((await approve('esi', null)).status).toBe(401);
    expect(firestore.docs.get('members/esi')).toMatchObject({ status: 'pending' });
  });

  it('only allows POST', async () => {
    expect((await send('GET', '/v1/registrations/ama/approve')).status).toBe(405);
  });
});

describe('POST /v1/registrations/{uid}/reject (FR-2.9, NKB-307)', () => {
  it('marks the registration rejected, with the reason in the audit log and the email', async () => {
    const response = await reject('ama', { reason: '  Not a WomenTrust alumna. ' });

    expect(await response.json()).toEqual({ uid: 'ama', status: 'rejected', emailed: true });
    expect(firestore.docs.get('members/ama')).toMatchObject({
      status: 'rejected',
      rejectedAt: firestore.now,
    });
    expect(firestore.docs.has('directory/ama')).toBe(false);
    expect(auditEntries()).toMatchObject([
      {
        action: 'registration.reject',
        target: { type: 'member', id: 'ama' },
        details: { name: 'Ama Serwaa Mensah', reason: 'Not a WomenTrust alumna.' },
      },
    ]);
    expect(emails()[0]).toMatchObject({ to: 'ama@example.com' });
    expect(emails()[0].text).toContain('Reason given: Not a WomenTrust alumna.');
  });

  it('takes no reason, or an empty one', async () => {
    await reject('ama');
    await reject('esi', { reason: '  ' });

    expect(auditEntries().map((entry) => entry['details'])).toEqual([
      { name: 'Ama Serwaa Mensah' },
      { name: 'Esi Owusu' },
    ]);
    expect(emails().every(({ text }) => !text?.includes('Reason given'))).toBe(true);
  });

  it('refuses a reason that is not text or is too long', async () => {
    expect((await reject('ama', { reason: 5 })).status).toBe(400);
    expect((await reject('ama', { reason: 'x'.repeat(501) })).status).toBe(400);
    expect(firestore.docs.get('members/ama')).toMatchObject({ status: 'pending' });
  });

  it('is for admins only', async () => {
    expect((await reject('esi', {}, 'ama')).status).toBe(403);
    expect(firestore.docs.get('members/esi')).toMatchObject({ status: 'pending' });
  });
});
