import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FakeFirestore } from './fake-firestore';
import worker from './index';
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
  status: 'active',
  createdAt: new Date('2026-11-02T09:00:00Z'),
  updatedAt: new Date('2026-11-02T09:00:00Z'),
};

const LISTED = {
  firstNames: 'Ama Serwaa',
  surname: 'Mensah',
  photoPath: AMA.photoPath,
  courseOrOccupation: 'Civil engineer',
  graduationYear: 2020,
};

let firestore: FakeFirestore;

// Kofi is an admin. Ama is an active member, listed in the directory; Esi is pending.
beforeEach(() => {
  ({ firestore } = mockEmulators());
  firestore.docs.set('users/kofi', { role: 'admin', email: 'kofi@example.com', name: 'Kofi' });
  firestore.docs.set('users/ama', { role: 'member', email: 'ama@example.com' });
  firestore.docs.set('users/esi', { role: 'member', email: 'esi@example.com' });
  firestore.docs.set('members/ama', { ...AMA });
  firestore.docs.set('directory/ama', { ...LISTED });
  firestore.docs.set('members/esi', { ...AMA, firstNames: 'Esi', status: 'pending' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function send(method: string, path: string, body?: unknown, uid = 'kofi') {
  const extra = uid === 'kofi' ? { role: 'admin', email: 'kofi@example.com' } : {};
  const request = new Request(`https://api.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...signedIn(uid, extra) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

const edit = (member: string, body: unknown, uid?: string) =>
  send('PATCH', `/v1/members/${member}`, body, uid);
const deactivate = (member: string, uid?: string) =>
  send('POST', `/v1/members/${member}/deactivate`, {}, uid);
const reactivate = (member: string, uid?: string) =>
  send('POST', `/v1/members/${member}/reactivate`, {}, uid);

function auditEntries() {
  return [...firestore.docs]
    .filter(([path]) => path.startsWith('auditLog/'))
    .map(([, entry]) => entry);
}

describe('PATCH /v1/members/{uid} (FR-3.8)', () => {
  it("saves the changed fields, updates the directory, and logs which fields with the admin's identity and time", async () => {
    const response = await edit('ama', {
      surname: ' Mensah-Bonsu ',
      dateOfBirth: '1998-03-02',
      courseOrOccupation: 'Civil engineer',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uid: 'ama', changed: ['surname', 'dateOfBirth'] });
    const profile = firestore.docs.get('members/ama')!;
    expect(profile).toMatchObject({ surname: 'Mensah-Bonsu', dateOfBirth: '1998-03-02' });
    expect(profile['updatedAt']).not.toEqual(AMA.updatedAt);
    expect(firestore.docs.get('directory/ama')).toEqual({ ...LISTED, surname: 'Mensah-Bonsu' });

    const [entry] = auditEntries();
    expect(auditEntries()).toHaveLength(1);
    expect(entry).toMatchObject({
      actor: { uid: 'kofi', email: 'kofi@example.com' },
      action: 'member.edit',
      target: { type: 'member', id: 'ama' },
      // The fields only: never the member's name or date of birth (NKB-309).
      details: { fields: 'surname, dateOfBirth' },
    });
    expect(entry['at']).toBeInstanceOf(Date);
  });

  it('changes nothing and logs nothing when no field differs', async () => {
    const response = await edit('ama', { surname: 'Mensah', graduationYear: 2020 });

    expect(await response.json()).toEqual({ uid: 'ama', changed: [] });
    expect(firestore.docs.get('members/ama')!['updatedAt']).toEqual(AMA.updatedAt);
    expect(auditEntries()).toEqual([]);
  });

  it('edits a member of any status, as a deactivated member cannot edit their own', async () => {
    firestore.docs.set('members/ama', { ...AMA, status: 'deactivated' });
    firestore.docs.delete('directory/ama');

    expect((await edit('ama', { courseOrOccupation: 'Engineer' })).status).toBe(200);
    expect(firestore.docs.get('members/ama')!['courseOrOccupation']).toBe('Engineer');
    // Still deactivated, so still not listed.
    expect(firestore.docs.has('directory/ama')).toBe(false);
  });

  it('checks the details as registration does', async () => {
    expect((await edit('ama', { dateOfBirth: '1998-02-30' })).status).toBe(400);
    expect((await edit('ama', { graduationYear: 1980 })).status).toBe(400);
    expect((await edit('ama', { surname: '  ' })).status).toBe(400);
    expect(auditEntries()).toEqual([]);
  });

  it('refuses the status, the photo and any other field', async () => {
    expect((await edit('ama', { status: 'active' })).status).toBe(400);
    const photo = await edit('ama', { photoPath: 'photos/kofi/1.jpg' });
    expect(photo.status).toBe(400);
    expect(await photo.json()).toMatchObject({ error: 'Only the member can change their photo' });
    expect(firestore.docs.get('members/ama')).toEqual(AMA);
  });

  it('refuses members, and answers 404 for no such member', async () => {
    expect((await edit('ama', { surname: 'Owusu' }, 'esi')).status).toBe(403);
    expect((await edit('kwame', { surname: 'Owusu' })).status).toBe(404);
    expect((await edit('not-a-uid', { surname: 'Owusu' })).status).toBe(404);
    expect(auditEntries()).toEqual([]);
  });
});

describe('POST /v1/members/{uid}/deactivate and /reactivate (FR-3.8)', () => {
  it('deactivates an active member, takes them out of the directory, and logs it', async () => {
    const response = await deactivate('ama');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uid: 'ama', status: 'deactivated' });
    expect(firestore.docs.get('members/ama')).toMatchObject({
      status: 'deactivated',
      deactivatedAt: expect.any(Date),
    });
    expect(firestore.docs.has('directory/ama')).toBe(false);
    expect(auditEntries()).toMatchObject([
      {
        actor: { uid: 'kofi' },
        action: 'member.deactivate',
        target: { type: 'member', id: 'ama' },
        at: expect.any(Date),
      },
    ]);
  });

  it('reactivates a deactivated member, lists them again, and logs it', async () => {
    await deactivate('ama');

    const response = await reactivate('ama');

    expect(await response.json()).toEqual({ uid: 'ama', status: 'active' });
    expect(firestore.docs.get('members/ama')).toMatchObject({
      status: 'active',
      deactivatedAt: expect.any(Date),
      reactivatedAt: expect.any(Date),
    });
    expect(firestore.docs.get('directory/ama')).toEqual(LISTED);
    expect(auditEntries().map(({ action }) => action)).toEqual([
      'member.deactivate',
      'member.reactivate',
    ]);
  });

  it('refuses to deactivate anyone not active, or reactivate anyone not deactivated', async () => {
    const pending = await deactivate('esi');
    expect(pending.status).toBe(409);
    expect(await pending.json()).toMatchObject({
      error: 'Only an active member can be deactivated',
    });
    expect((await reactivate('ama')).status).toBe(409);
    await deactivate('ama');
    expect((await deactivate('ama')).status).toBe(409);
    expect(auditEntries()).toHaveLength(1);
  });

  it('refuses members, and answers 404 for no such member', async () => {
    expect((await deactivate('ama', 'esi')).status).toBe(403);
    expect((await deactivate('kwame')).status).toBe(404);
    expect((await reactivate('kwame')).status).toBe(404);
    expect(firestore.docs.get('members/ama')!['status']).toBe('active');
  });

  it('takes only POST', async () => {
    expect((await send('GET', '/v1/members/ama/deactivate')).status).toBe(405);
  });
});
