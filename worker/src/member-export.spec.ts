import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FakeFirestore } from './fake-firestore';
import worker from './index';
import { MAX_EXPORT_MEMBERS } from './member-export';
import { RECENT_SIGN_IN_MINUTES, RECENT_SIGN_IN_REQUIRED } from './roles';
import { emulatorEnv, mockEmulators, signedIn } from './test-helpers';

const env = emulatorEnv({ EMAIL_PROVIDER: 'log' });

/** The emails Firebase Auth holds; Esi's account has none, and Yaw's is gone. */
const AUTH_EMAILS: Record<string, string | undefined> = {
  kofi: 'kofi@example.com',
  ama: 'ama@example.com',
  kwame: 'kwame@example.com',
  esi: undefined,
};

let firestore: FakeFirestore;
let lookups: string[][];

beforeEach(() => {
  const mocks = mockEmulators();
  firestore = mocks.firestore;
  firestore.docs.set('users/kofi', { role: 'admin', email: 'kofi@example.com', name: 'Kofi' });
  firestore.docs.set('users/ama', { role: 'member', email: 'ama@example.com' });
  lookups = [];
  // Firebase Auth answers a lookup of many accounts with those it has.
  const emulators = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const { localId } = url.endsWith('accounts:lookup')
      ? (JSON.parse(String(init?.body)) as { localId: string[] })
      : { localId: [] };
    if (localId.length > 1 || (localId.length === 1 && localId[0] !== 'kofi')) {
      lookups.push(localId);
      return Response.json({
        users: localId
          .filter((uid) => uid in AUTH_EMAILS || /^m\d+$/.test(uid))
          .map((uid) => ({ localId: uid, email: AUTH_EMAILS[uid] })),
      });
    }
    return emulators(input, init);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function exportMembers(body: unknown, uid = 'kofi', extra: Record<string, unknown> = {}) {
  const role = uid === 'kofi' ? { role: 'admin', email: 'kofi@example.com' } : {};
  const request = new Request('https://api.test/v1/members/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...signedIn(uid, { ...role, ...extra }) },
    body: JSON.stringify(body),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

function auditEntries() {
  return firestore.auditLog().map(([, entry]) => entry);
}

const FILTERS = {
  status: 'active',
  graduationYear: 2020,
  constitution: 'toAccept',
  searched: true,
};

describe('POST /v1/members/export (FR-3.6)', () => {
  it("records the export with the admin's identity and time, and gives the members' emails", async () => {
    const response = await exportMembers({
      format: 'xlsx',
      uids: ['ama', 'esi', 'yaw'],
      filters: FILTERS,
    });

    expect(response.status).toBe(200);
    // Esi's account has no email and Yaw's is gone, so neither has one to give.
    expect(await response.json()).toEqual({ emails: { ama: 'ama@example.com' } });

    const [entry] = auditEntries();
    expect(auditEntries()).toHaveLength(1);
    expect(entry).toMatchObject({
      actor: { uid: 'kofi', email: 'kofi@example.com' },
      action: 'members.export',
      target: null,
      // Whether there was a name search, never its text, which may be a member's name.
      details: {
        format: 'xlsx',
        members: 3,
        status: 'active',
        graduationYear: 2020,
        constitution: 'toAccept',
        searched: true,
      },
    });
    expect(entry['at']).toBeInstanceOf(Date);
  });

  it('records an export of the whole list, with no filters', async () => {
    const response = await exportMembers({ format: 'csv', uids: ['ama'] });

    expect(response.status).toBe(200);
    expect(auditEntries()[0]).toMatchObject({
      details: {
        format: 'csv',
        members: 1,
        status: null,
        graduationYear: null,
        constitution: null,
        searched: false,
      },
    });
  });

  it('looks up the emails 100 accounts at a time', async () => {
    const uids = Array.from({ length: 250 }, (_, index) => `m${index}`);

    expect((await exportMembers({ format: 'csv', uids })).status).toBe(200);
    expect(lookups.map((batch) => batch.length)).toEqual([100, 100, 50]);
  });

  it('exports as many members as it allows, inside the subrequest limit', async () => {
    const uids = Array.from({ length: MAX_EXPORT_MEMBERS }, (_, index) => `m${index}`);

    expect((await exportMembers({ format: 'csv', uids })).status).toBe(200);
    // 2,000 members: 20 lookups, leaving room under the free plan's 50 subrequests.
    expect(lookups).toHaveLength(MAX_EXPORT_MEMBERS / 100);
    expect(lookups.length).toBeLessThanOrEqual(20);
  });

  it('says how many it allows when asked for more', async () => {
    const uids = Array.from({ length: MAX_EXPORT_MEMBERS + 1 }, (_, index) => `m${index}`);

    const response = await exportMembers({ format: 'csv', uids });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'Export at most 2,000 members at a time: narrow the list with the filters',
    });
    expect(lookups).toEqual([]);
    expect(auditEntries()).toEqual([]);
  });

  it('asks for a recent sign-in, and records nothing until then', async () => {
    const longAgo = { auth_time: Math.floor(Date.now() / 1000) - RECENT_SIGN_IN_MINUTES * 60 - 5 };

    const response = await exportMembers({ format: 'csv', uids: ['ama'] }, 'kofi', longAgo);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: RECENT_SIGN_IN_REQUIRED });
    expect(auditEntries()).toEqual([]);
    expect(lookups).toEqual([]);
  });

  it('refuses a member', async () => {
    const response = await exportMembers({ format: 'csv', uids: ['ama'] }, 'ama');

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only admins can do this' });
    expect(auditEntries()).toEqual([]);
  });

  it.each([
    ['an unknown format', { format: 'pdf', uids: ['ama'] }],
    ['no members', { format: 'csv', uids: [] }],
    ['a user ID that is not one', { format: 'csv', uids: ['ama/../kofi'] }],
    ['a member twice', { format: 'csv', uids: ['ama', 'ama'] }],
    [
      'too many members',
      { format: 'csv', uids: Array.from({ length: MAX_EXPORT_MEMBERS + 1 }, (_, i) => `m${i}`) },
    ],
    ['an unknown status', { format: 'csv', uids: ['ama'], filters: { status: 'banned' } }],
    [
      'a year that is not one',
      { format: 'csv', uids: ['ama'], filters: { graduationYear: '2020' } },
    ],
    ['filters that are not an object', { format: 'csv', uids: ['ama'], filters: ['active'] }],
    [
      'an unknown constitution filter',
      { format: 'csv', uids: ['ama'], filters: { constitution: 'refused' } },
    ],
  ])('refuses %s, recording nothing', async (_, body) => {
    expect((await exportMembers(body)).status).toBe(400);
    expect(auditEntries()).toEqual([]);
  });

  it('records nothing and gives nothing when the emails cannot be looked up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetch = vi.mocked(globalThis.fetch);
    const answer = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (input, init) =>
      String(input).endsWith('accounts:lookup') && String(init?.body).includes('ama')
        ? new Response('down', { status: 503 })
        : answer(input, init),
    );

    expect((await exportMembers({ format: 'csv', uids: ['ama'] })).status).toBe(500);
    expect(auditEntries()).toEqual([]);
  });

  it('allows only POST', async () => {
    const request = new Request('https://api.test/v1/members/export', {
      headers: signedIn('kofi', { role: 'admin', email: 'kofi@example.com' }),
    }) as Request<unknown, IncomingRequestCfProperties>;
    expect((await worker.fetch(request, env)).status).toBe(405);
  });
});
