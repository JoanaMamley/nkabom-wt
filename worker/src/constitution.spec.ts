import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FakeFirestore } from './fake-firestore';
import worker from './index';
import { MAX_CONSTITUTION_TEXT_LENGTH } from './model';
import { emulatorEnv, mockEmulators, signedIn } from './test-helpers';

const env = emulatorEnv();

const TEXT = [
  'We, the alumnae of WomensTrust,',
  '',
  '# Article 1: Name',
  '## Section 1.1',
  'The association is called Nkabom.',
  '# Article 2: Members',
  'Every alumna may join.',
].join('\n');

const VERSION = {
  version: ' 1.0 ',
  effectiveDate: '2026-12-01',
  summary: ' First version. ',
  text: TEXT,
};

let firestore: FakeFirestore;

// Kofi is an admin and Ama a member.
beforeEach(() => {
  ({ firestore } = mockEmulators());
  firestore.docs.set('users/kofi', {
    role: 'admin',
    email: 'kofi@example.com',
    name: 'Kofi Boateng',
  });
  firestore.docs.set('users/ama', { role: 'member', email: 'ama@example.com' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function publish(body: unknown, uid: string | null = 'kofi', method = 'POST') {
  const extra = uid === 'kofi' ? { role: 'admin', name: 'Kofi Boateng' } : {};
  const request = new Request('https://api.test/v1/constitution', {
    method,
    headers: { 'Content-Type': 'application/json', ...(uid ? signedIn(uid, extra) : {}) },
    body: JSON.stringify(body),
  }) as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(request, env);
}

async function errorOf(response: Response) {
  return { status: response.status, ...((await response.json()) as { error: string }) };
}

function versions() {
  return [...firestore.docs].filter(([path]) => path.startsWith('constitutionVersions/'));
}

function auditEntries() {
  return firestore.auditLog().map(([, entry]) => entry);
}

describe('POST /v1/constitution (FR-6.4 to FR-6.6, NKB-702)', () => {
  it('publishes a version, makes it current and records it in the audit log, in one commit', async () => {
    const response = await publish(VERSION);

    expect(response.status).toBe(201);
    const published = (await response.json()) as { id: string };
    expect(published).toMatchObject({
      version: '1.0',
      effectiveDate: '2026-12-01',
      summary: 'First version.',
      publishedByUid: 'kofi',
    });
    const [[path, record]] = versions();
    expect(path).toBe(`constitutionVersions/${published.id}`);
    expect(record).toMatchObject({ version: '1.0', text: TEXT, publishedByUid: 'kofi' });
    expect(firestore.docs.get('constitution/current')).toMatchObject({
      current: { id: published.id, version: '1.0' },
      versions: [{ id: published.id, version: '1.0', summary: 'First version.' }],
    });
    expect(auditEntries()).toMatchObject([
      {
        actor: { uid: 'kofi' },
        action: 'constitution.publish',
        target: { type: 'constitution', id: published.id },
        details: { version: '1.0' },
        at: firestore.now,
      },
    ]);
    expect(firestore.dataCommits).toHaveLength(1);
  });

  it("keeps the admin's name and email out of what every logged-in account reads", async () => {
    await publish(VERSION);

    // Every logged-in account reads both documents; the admin is named only by user ID.
    const [[, record]] = versions();
    const index = firestore.docs.get('constitution/current');
    for (const readable of [record, index]) {
      expect(JSON.stringify(readable)).not.toContain('kofi@example.com');
      expect(JSON.stringify(readable)).not.toContain('Kofi Boateng');
    }
  });

  it('keeps earlier versions as they were, listing the newest first', async () => {
    await publish(VERSION);
    const [[firstPath, first]] = versions();

    await publish({ ...VERSION, version: '2.0', text: '# Article 1\nChanged.' });

    expect(firestore.docs.get(firstPath)).toEqual(first);
    expect(versions()).toHaveLength(2);
    const index = firestore.docs.get('constitution/current') as {
      current: { version: string };
      versions: { version: string }[];
    };
    expect(index.current.version).toBe('2.0');
    expect(index.versions.map(({ version }) => version)).toEqual(['2.0', '1.0']);
  });

  it('refuses a version number already published, ignoring case', async () => {
    await publish({ ...VERSION, version: 'Amendment A' });

    expect(await errorOf(await publish({ ...VERSION, version: 'amendment a' }))).toEqual({
      status: 409,
      error: 'Version amendment a has already been published',
    });
    expect(versions()).toHaveLength(1);
  });

  it('saves the text with one kind of line ending', async () => {
    await publish({ ...VERSION, text: '# Article 1\r\nFirst.\r\n\r\n## Section 1\rSecond.' });

    expect(versions()[0][1]['text']).toBe('# Article 1\nFirst.\n\n## Section 1\nSecond.');
  });

  it.each([
    ['no version number', { version: '  ' }, 'The version number must be 1 to 40 characters'],
    ['a long version number', { version: 'v'.repeat(41) }, 'The version number must be'],
    ['no effective date', { effectiveDate: '' }, 'The effective date must be a real date'],
    ['an impossible date', { effectiveDate: '2026-02-30' }, 'The effective date must be'],
    ['no summary', { summary: '' }, 'The summary of changes must be 1 to 1000 characters'],
    ['no text', { text: ' ' }, 'The constitution must be 1 to'],
    [
      'too long a text',
      { text: `# Article 1\n${'a'.repeat(MAX_CONSTITUTION_TEXT_LENGTH)}` },
      'The constitution must be 1 to',
    ],
    ['a text with no article', { text: 'Just words.\n## Section 1' }, 'Start each article'],
    ['another field', { publishedAt: '2020-01-01' }, 'publishedAt cannot be set'],
  ])('refuses %s', async (_case, overrides, message) => {
    const response = await publish({ ...VERSION, ...overrides });

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(message);
    expect(versions()).toEqual([]);
    expect(auditEntries()).toEqual([]);
  });

  it('is for admins only', async () => {
    expect(await errorOf(await publish(VERSION, 'ama'))).toEqual({
      status: 403,
      error: 'Only admins can do this',
    });
    expect((await publish(VERSION, null)).status).toBe(401);
    expect(versions()).toEqual([]);
  });

  it('cannot change or delete a version: there is no such endpoint', async () => {
    expect((await publish(VERSION, 'kofi', 'PATCH')).status).toBe(405);
    expect((await publish(VERSION, 'kofi', 'DELETE')).status).toBe(405);
  });
});
