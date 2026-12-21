import { createExecutionContext, createMessageBatch, getQueueResult } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOTICES_PER_STEP } from './constitution-notices';
import { BULK_EMAILS_PER_DAY } from './email';
import type { Env } from './env';
import type { FakeFirestore } from './fake-firestore';
import worker from './index';
import type { ConstitutionVersionSummary } from './model';
import type { JobMessage } from './tasks';
import { emulatorEnv, mockEmulators } from './test-helpers';

let firestore: FakeFirestore;
let fetch: ReturnType<typeof mockEmulators>['fetch'];
let queued: JobMessage[];
let env: Env;
let log: ReturnType<typeof vi.spyOn>;

const day1 = Date.parse('2026-12-21T10:00:00Z');
const day2 = Date.parse('2026-12-22T02:00:00Z');

const V2: ConstitutionVersionSummary = {
  id: 'v2',
  version: '2.0',
  effectiveDate: '2026-12-21',
  summary: 'Article 3 now lets students vote.',
  publishedAt: new Date(day1),
  publishedByUid: 'kofi',
};

beforeEach(() => {
  ({ firestore, fetch } = mockEmulators());
  queued = [];
  env = emulatorEnv({
    EMAIL_PROVIDER: 'log',
    JOBS: { send: vi.fn(async (body: JobMessage) => void queued.push(body)) } as never,
  });
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(day1);
  publishVersion(V2);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function publishVersion(current: ConstitutionVersionSummary) {
  firestore.docs.set('constitution/current', { current, versions: [current] });
}

function member(uid: string, fields: Record<string, unknown> = {}) {
  firestore.docs.set(`members/${uid}`, {
    firstNames: `${uid[0].toUpperCase()}${uid.slice(1)} Akua`,
    surname: 'Mensah',
    status: 'active',
    constitutionVersionId: 'v1',
    ...fields,
  });
  firestore.docs.set(`users/${uid}`, { role: 'member', email: `${uid}@example.com` });
}

function members(count: number) {
  for (let i = 0; i < count; i++) {
    member(`m${String(i).padStart(3, '0')}`);
  }
}

async function consume(body: JobMessage, attempts = 1) {
  const batch = createMessageBatch<JobMessage>('nkabom-jobs', [
    { id: 'msg', timestamp: new Date(), attempts, body },
  ]);
  const retry = vi.spyOn(batch.messages[0], 'retry');
  const ctx = createExecutionContext();
  await worker.queue(batch, env);
  const { explicitAcks } = await getQueueResult(batch, ctx);
  return { acked: explicitAcks.length > 0, retried: retry.mock.calls.length > 0 };
}

// Runs the task, then each step it queues, as the queue would. Returns the invocations it took.
async function notify(scheduledTime = Date.now()) {
  let invocations = 1;
  await consume({ type: 'task', schedule: 'daily', task: 'notifyConstitution', scheduledTime });
  while (queued.length > 0) {
    await consume(queued.shift()!);
    invocations++;
  }
  return invocations;
}

/** The emails "sent" through the log provider: [to, subject, text]. */
function emails(): [string, string, string][] {
  return log.mock.calls
    .filter(([text]: unknown[]) => text === 'Email not sent (EMAIL_PROVIDER=log)')
    .map(([, { to, subject }, text]: [unknown, { to: string; subject: string }, string]) => [
      to,
      subject,
      text,
    ]);
}

function recipients() {
  return emails().map(([to]) => to);
}

describe('constitution notices (FR-6.7, NKB-704)', () => {
  it('emails each approved member the summary of changes, never the text', async () => {
    member('ama');

    await notify();

    const [[to, subject, text]] = emails();
    expect(to).toBe('ama@example.com');
    expect(subject).toBe('The Nkabom constitution has changed');
    expect(text).toContain('Hello Ama,');
    expect(text).toContain('Version 2.0 of the Nkabom constitution has been published.');
    expect(text).toContain('What changed: Article 3 now lets students vote.');
    expect(text).toContain('Log in to Nkabom: http://localhost:4200');
    expect(firestore.docs.get('members/ama')?.['constitutionNotifiedVersionId']).toBe('v2');
  });

  it('emails only approved members who have not accepted the version or been told of it', async () => {
    member('ama');
    member('abena', { status: 'pending' });
    member('akos', { status: 'rejected' });
    member('efua', { status: 'deactivated' });
    member('esi', { constitutionVersionId: 'v2' });
    member('yaa', { constitutionNotifiedVersionId: 'v2' });
    member('adjoa', { constitutionNotifiedVersionId: 'v1' });

    await notify();

    expect(recipients().sort()).toEqual(['adjoa@example.com', 'ama@example.com']);
  });

  it('tells each member once, however often it runs, and then stops reading the members', async () => {
    members(3);

    await notify();
    await notify(day2);
    expect(recipients()).toHaveLength(3);
    expect(firestore.docs.get('constitutionNotices/v2')).toMatchObject({ version: '2.0' });

    fetch.mockClear();
    await notify(day2 + 60_000);
    const queries = fetch.mock.calls.filter(([url]) => String(url).endsWith(':runQuery'));
    expect(queries).toEqual([]);
    expect(recipients()).toHaveLength(3);
  });

  it(`sends ${NOTICES_PER_STEP} emails per queued step`, async () => {
    members(NOTICES_PER_STEP * 2 + 5);

    expect(await notify()).toBe(3);
    expect(recipients()).toHaveLength(NOTICES_PER_STEP * 2 + 5);
  });

  it(`sends at most ${BULK_EMAILS_PER_DAY} a day, carrying on with the rest the next day`, async () => {
    members(BULK_EMAILS_PER_DAY + 30);

    await notify();
    expect(recipients()).toHaveLength(BULK_EMAILS_PER_DAY);
    await notify(Date.now() + 60_000);
    expect(recipients()).toHaveLength(BULK_EMAILS_PER_DAY);

    vi.setSystemTime(day2);
    await notify();
    expect(recipients()).toHaveLength(BULK_EMAILS_PER_DAY + 30);
    expect(new Set(recipients()).size).toBe(BULK_EMAILS_PER_DAY + 30);
  });

  it("counts what other bulk emails have used of the day's allowance", async () => {
    firestore.docs.set('bulkEmails/daily', { day: '2026-12-21', count: BULK_EMAILS_PER_DAY - 2 });
    members(5);

    await notify();

    expect(recipients()).toHaveLength(2);
    expect(firestore.docs.get('bulkEmails/daily')).toEqual({
      day: '2026-12-21',
      count: BULK_EMAILS_PER_DAY,
    });
  });

  it('stops when a newer version is published, whose own run tells everyone of it', async () => {
    members(NOTICES_PER_STEP + 5);
    await consume({
      type: 'task',
      schedule: 'daily',
      task: 'notifyConstitution',
      scheduledTime: day1,
    });
    expect(recipients()).toHaveLength(NOTICES_PER_STEP);

    publishVersion({ ...V2, id: 'v3', version: '3.0' });
    await consume(queued.shift()!);

    expect(recipients()).toHaveLength(NOTICES_PER_STEP);
    expect(queued).toEqual([]);
  });

  it('retries a step that could send to no one, recording no one as told', async () => {
    env = { ...env, EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'key' };
    member('ama');

    const { retried } = await consume({
      type: 'task',
      schedule: 'daily',
      task: 'notifyConstitution',
      scheduledTime: day1,
    });

    expect(retried).toBe(true);
    expect(firestore.docs.get('members/ama')?.['constitutionNotifiedVersionId']).toBeUndefined();
  });

  it('does nothing before a constitution is published', async () => {
    firestore.docs.delete('constitution/current');
    member('ama');

    await notify();

    expect(recipients()).toEqual([]);
    expect(firestore.commits.filter((writes) => writes.length > 0)).toHaveLength(1);
  });
});
