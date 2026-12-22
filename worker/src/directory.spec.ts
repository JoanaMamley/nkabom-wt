import { env as bindings } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  directoryEntry,
  directoryIndexTask,
  MAX_PHOTO_LINKS,
  syncDirectory,
  unlistFromIndex,
} from './directory';
import type { Env } from './env';
import { FakeFirestore } from './fake-firestore';
import { DELETE_FIELD, WriteBatch } from './firestore';
import worker from './index';
import type { MemberProfile } from './model';
import type { JobRun } from './tasks';
import { emulatorEnv, mockEmulators, signedIn } from './test-helpers';

const profile = {
  firstNames: 'Ama Serwaa',
  surname: 'Mensah',
  dateOfBirth: '1998-02-28',
  stage: 'graduate',
  courseOrOccupation: 'Civil engineer',
  graduationYear: 2020,
  photoPath: 'photos/ama/0f8fad5b-d9cb-469f-a165-70867728950e.webp',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-02-01T00:00:00Z'),
} as MemberProfile;

const entry = {
  firstNames: 'Ama Serwaa',
  surname: 'Mensah',
  photoPath: 'photos/ama/0f8fad5b-d9cb-469f-a165-70867728950e.webp',
  courseOrOccupation: 'Civil engineer',
  graduationYear: 2020,
};

// The writes syncDirectory adds for ama's profile and current entry.
function sync(current: MemberProfile | null, listed: Record<string, unknown> | null) {
  const batch = new WriteBatch();
  syncDirectory(batch, 'ama', current, listed);
  return batch.writes;
}

describe('directoryEntry', () => {
  it('keeps only the directory fields of an active member', () => {
    expect(directoryEntry(profile)).toEqual(entry);
  });

  it('never includes the date of birth, stage, status or times', () => {
    expect(directoryEntry(profile)).not.toHaveProperty('dateOfBirth');
    expect(directoryEntry(profile)).not.toHaveProperty('stage');
    expect(directoryEntry(profile)).not.toHaveProperty('status');
    expect(directoryEntry(profile)).not.toHaveProperty('updatedAt');
  });

  it.each(['pending', 'rejected', 'deactivated'])('leaves out a %s member', (status) => {
    expect(directoryEntry({ ...profile, status } as MemberProfile)).toBeNull();
  });

  it('leaves out a deleted profile', () => {
    expect(directoryEntry(null)).toBeNull();
  });
});

describe('syncDirectory', () => {
  const unlisted = { op: 'setFields', path: 'directoryIndex/all', data: { ama: DELETE_FIELD } };

  it('lists a member once they are active, in the directory and the index', () => {
    expect(sync(profile, null)).toEqual([
      { op: 'set', path: 'directory/ama', data: entry },
      { op: 'setFields', path: 'directoryIndex/all', data: { ama: entry } },
    ]);
  });

  it('does not list a pending member', () => {
    expect(sync({ ...profile, status: 'pending' }, null)).toEqual([]);
  });

  it('updates the entry when a listed field changes', () => {
    const changed = { ...entry, courseOrOccupation: 'Site manager' };
    expect(sync({ ...profile, courseOrOccupation: 'Site manager' }, entry)).toEqual([
      { op: 'set', path: 'directory/ama', data: changed },
      { op: 'setFields', path: 'directoryIndex/all', data: { ama: changed } },
    ]);
  });

  it('writes nothing when only unlisted fields change', () => {
    expect(sync({ ...profile, dateOfBirth: '1998-03-01', updatedAt: new Date() }, entry)).toEqual(
      [],
    );
  });

  it.each(['rejected', 'deactivated'])('removes a member who becomes %s', (status) => {
    expect(sync({ ...profile, status } as MemberProfile, entry)).toEqual([
      { op: 'delete', path: 'directory/ama' },
      unlisted,
    ]);
  });

  it('removes a member whose profile is deleted', () => {
    expect(sync(null, entry)).toEqual([{ op: 'delete', path: 'directory/ama' }, unlisted]);
  });

  it('replaces an entry holding a field it should not have', () => {
    expect(sync(profile, { ...entry, dateOfBirth: '1998-02-28' })).toEqual([
      { op: 'set', path: 'directory/ama', data: entry },
      { op: 'setFields', path: 'directoryIndex/all', data: { ama: entry } },
    ]);
  });

  it('takes a deleted account out of the index', () => {
    const batch = new WriteBatch();
    unlistFromIndex(batch, 'ama');
    expect(batch.writes).toEqual([unlisted]);
  });
});

// The writes as Firestore applies them, through the fake's handling of setFields' field masks.
describe('the directory index in Firestore', () => {
  const env = emulatorEnv();
  let firestore: FakeFirestore;

  beforeEach(() => {
    firestore = mockEmulators().firestore;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function commitSync(uid: string, current: MemberProfile | null, listed: unknown) {
    const { commit } = await import('./firestore');
    const batch = new WriteBatch();
    syncDirectory(batch, uid, current, listed as Record<string, unknown> | null);
    await commit(env, batch);
  }

  it('adds and removes one member without touching the others', async () => {
    // A user ID starting with a digit is not a plain field name, so it must be quoted.
    await commitSync('9kofi', { ...profile, firstNames: 'Akosua' }, null);
    await commitSync('ama', profile, null);
    expect(firestore.docs.get('directoryIndex/all')).toEqual({
      '9kofi': { ...entry, firstNames: 'Akosua' },
      ama: entry,
    });

    await commitSync('ama', { ...profile, status: 'deactivated' }, entry);
    expect(firestore.docs.get('directoryIndex/all')).toEqual({
      '9kofi': { ...entry, firstNames: 'Akosua' },
    });
    expect(firestore.docs.has('directory/ama')).toBe(false);
  });
});

describe('buildDirectoryIndex', () => {
  const env = emulatorEnv();
  const run: JobRun = { schedule: 'daily', task: 'buildDirectoryIndex', scheduledTime: 0 };
  let firestore: FakeFirestore;
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    firestore = mockEmulators().firestore;
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds the index from the directory when there is none, copying only its fields', async () => {
    firestore.docs.set('directory/ama', { ...entry, dateOfBirth: '1998-02-28' });
    firestore.docs.set('directory/kofi', { ...entry, firstNames: 'Kofi' });

    await directoryIndexTask.run(env, run);

    expect(firestore.docs.get('directoryIndex/all')).toEqual({
      ama: entry,
      kofi: { ...entry, firstNames: 'Kofi' },
      _builtAt: firestore.now,
    });
    expect(log).toHaveBeenCalledWith('Directory index built', { members: 2 });
  });

  it('builds over an index made only of changes since it was deployed', async () => {
    firestore.docs.set('directory/ama', entry);
    firestore.docs.set('directory/kofi', { ...entry, firstNames: 'Kofi' });
    firestore.docs.set('directoryIndex/all', { kofi: { ...entry, firstNames: 'Kofi' } });

    await directoryIndexTask.run(env, run);

    expect(Object.keys(firestore.docs.get('directoryIndex/all')!).sort()).toEqual([
      '_builtAt',
      'ama',
      'kofi',
    ]);
  });

  it('reads only when it was built once it has been, and writes nothing', async () => {
    firestore.docs.set('directory/ama', entry);
    firestore.docs.set('directoryIndex/all', { _builtAt: new Date('2026-12-01') });

    await directoryIndexTask.run(env, run);

    expect(firestore.commits).toEqual([]);
    expect(firestore.docs.get('directoryIndex/all')).toEqual({ _builtAt: new Date('2026-12-01') });
  });

  it('builds an empty index for an empty directory', async () => {
    await directoryIndexTask.run(env, run);

    expect(firestore.docs.get('directoryIndex/all')).toEqual({ _builtAt: firestore.now });
  });
});

describe('POST /v1/directory/photo-urls', () => {
  const PHOTOS = (bindings as unknown as Env).PHOTOS;
  const env = emulatorEnv({ PHOTOS, PHOTO_LINK_KEY: 'test-photo-link-key' });
  const kofiPhoto = 'photos/kofi/1f8fad5b-d9cb-469f-a165-70867728950e.jpg';
  let firestore: FakeFirestore;

  // Ama and Kofi are approved members, Esi is pending, and Efua an admin.
  beforeEach(() => {
    firestore = mockEmulators().firestore;
    firestore.docs.set('users/ama', { role: 'member' });
    firestore.docs.set('users/esi', { role: 'member' });
    firestore.docs.set('users/efua', { role: 'admin' });
    firestore.docs.set('directory/ama', entry);
    firestore.docs.set('directory/kofi', { ...entry, photoPath: kofiPhoto });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function photoUrls(uid: string | null, body: unknown) {
    const request = new Request('https://api.test/v1/directory/photo-urls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(uid ? signedIn(uid) : {}) },
      body: JSON.stringify(body),
    }) as Request<unknown, IncomingRequestCfProperties>;
    return worker.fetch(request, env);
  }

  it("gives an approved member links to other members' photos, keyed by user ID", async () => {
    const response = await photoUrls('ama', { uids: ['kofi', 'ama'] });
    const result = (await response.json()) as { urls: Record<string, string>; expiresIn: number };

    expect(response.status).toBe(200);
    expect(Object.keys(result.urls).sort()).toEqual(['ama', 'kofi']);
    expect(new URL(result.urls['kofi']).pathname).toBe(`/${kofiPhoto}`);
    expect(new URL(result.urls['ama']).pathname).toBe(`/${entry.photoPath}`);
    expect(result.expiresIn).toBe(600);
  });

  it('gives no link for a member not in the directory', async () => {
    firestore.docs.set('members/esi', { photoPath: 'photos/esi/x.jpg', status: 'pending' });

    const response = await photoUrls('ama', { uids: ['esi', 'nobody'] });

    expect(await response.json()).toEqual({ urls: {}, expiresIn: 600 });
  });

  it('refuses a member who is not approved', async () => {
    const response = await photoUrls('esi', { uids: ['kofi'] });

    expect(response.status).toBe(403);
  });

  it('gives an admin links, though admins are not in the directory', async () => {
    const response = await photoUrls('efua', { uids: ['kofi'] });

    expect(response.status).toBe(200);
    expect(Object.keys(((await response.json()) as { urls: object }).urls)).toEqual(['kofi']);
  });

  it('requires sign-in', async () => {
    expect((await photoUrls(null, { uids: ['kofi'] })).status).toBe(401);
  });

  it.each([
    ['no list', {}],
    ['a list of something else', { uids: [42] }],
    ['a user ID that is not one', { uids: ['../members/kofi'] }],
    ['too many', { uids: Array.from({ length: MAX_PHOTO_LINKS + 1 }, (_, i) => `m${i}`) }],
  ])('refuses %s', async (_case, body) => {
    expect((await photoUrls('ama', body)).status).toBe(400);
  });
});
