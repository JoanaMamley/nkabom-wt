import { env as bindings } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Env } from './env';
import { FakeFirestore } from './fake-firestore';
import worker from './index';
import { emulatorEnv, signedIn } from './test-helpers';

// The local PHOTOS namespace from wrangler.jsonc.
const { PHOTOS } = bindings as unknown as Env;
const env = emulatorEnv({ PHOTOS, DEV_TOOLS: 'on' });

let firestore: FakeFirestore;
let accounts: Map<string, { email: string; createdAt: string; providerUserInfo?: object[] }>;

// Efua is the Primary Admin, Kofi an admin, Ama a member, and Yaw has an account but no users
// record yet. The fetch stand-in answers for the Auth emulator and the Firestore emulator.
beforeEach(() => {
  firestore = new FakeFirestore();
  firestore.docs.set('users/efua', { role: 'primaryAdmin', email: 'efua@example.com' });
  firestore.docs.set('users/kofi', { role: 'admin', email: 'kofi@example.com' });
  firestore.docs.set('users/ama', { role: 'member', email: 'ama@example.com' });
  firestore.docs.set('members/ama', { firstNames: 'Ama' });
  firestore.docs.set('directory/ama', { firstNames: 'Ama' });
  firestore.docs.set('passwordResets/ama', { count: 1 });
  accounts = new Map(
    ['efua', 'kofi', 'ama', 'yaw'].map((uid, i) => [
      uid,
      {
        email: `${uid}@example.com`,
        createdAt: String(1000 + i),
        providerUserInfo: [{ providerId: 'password' }],
      },
    ]),
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (url.endsWith('accounts:query')) {
      // Like the Auth emulator, which has no paging: it refuses limit and gives every account.
      if ('limit' in body || 'offset' in body) {
        return Response.json({ error: { message: 'limit is not implemented.' } }, { status: 501 });
      }
      return Response.json({
        userInfo: [...accounts].map(([localId, account]) => ({
          localId,
          emailVerified: true,
          ...account,
        })),
      });
    }
    if (url.endsWith('accounts:lookup')) {
      const uid = (body['localId'] as string[])[0];
      const account = accounts.get(uid);
      return Response.json(
        account ? { users: [{ localId: uid, emailVerified: true, ...account }] } : {},
      );
    }
    if (url.endsWith('accounts:delete')) {
      accounts.delete(body['localId'] as string);
      return Response.json({});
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

function call(method: string, path: string, uid: string, testEnv: Env = env) {
  const request = new Request(`https://api.test${path}`, {
    method,
    headers: signedIn(uid),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, testEnv);
}

describe('the development accounts page (NKB-214)', () => {
  it('lists every account, newest first, with its role, for a Primary Admin', async () => {
    const response = await call('GET', '/v1/dev/accounts', 'efua');

    expect(response.status).toBe(200);
    const { accounts: listed } = (await response.json()) as {
      accounts: { uid: string; role: string | null; self: boolean; providers: string[] }[];
    };
    expect(listed.map(({ uid, role, self }) => [uid, role, self])).toEqual([
      ['yaw', null, false],
      ['ama', 'member', false],
      ['kofi', 'admin', false],
      ['efua', 'primaryAdmin', true],
    ]);
    expect(listed[0].providers).toEqual(['password']);
  });

  it('deletes an account and everything kept about it, and logs it', async () => {
    const photo = 'photos/ama/0f8fad5b-d9cb-469f-a165-70867728950e.webp';
    await PHOTOS.put(photo, 'a photo');

    const response = await call('DELETE', '/v1/dev/accounts/ama', 'efua');

    expect(response.status).toBe(200);
    expect(accounts.has('ama')).toBe(false);
    for (const path of ['users/ama', 'members/ama', 'directory/ama', 'passwordResets/ama']) {
      expect(firestore.docs.has(path)).toBe(false);
    }
    expect(await PHOTOS.get(photo)).toBeNull();
    const audit = [...firestore.docs].find(([path]) => path.startsWith('auditLog/'))?.[1];
    expect(audit).toMatchObject({
      action: 'account.devDelete',
      target: { type: 'member', id: 'ama' },
      details: { email: 'ama@example.com' },
    });
  });

  it('never deletes the Primary Admin’s own account', async () => {
    const response = await call('DELETE', '/v1/dev/accounts/efua', 'efua');

    expect(response.status).toBe(403);
    expect(accounts.has('efua')).toBe(true);
  });

  it('refuses admins and members', async () => {
    for (const uid of ['kofi', 'ama']) {
      expect((await call('GET', '/v1/dev/accounts', uid)).status).toBe(403);
      expect((await call('DELETE', '/v1/dev/accounts/yaw', uid)).status).toBe(403);
    }
    expect(accounts.has('yaw')).toBe(true);
  });

  it('does not exist without DEV_TOOLS, as in production', async () => {
    const production = emulatorEnv({ PHOTOS });

    expect((await call('GET', '/v1/dev/accounts', 'efua', production)).status).toBe(404);
    expect((await call('DELETE', '/v1/dev/accounts/ama', 'efua', production)).status).toBe(404);
    expect(accounts.has('ama')).toBe(true);
  });
});
