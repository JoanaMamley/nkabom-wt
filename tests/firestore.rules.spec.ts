import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

import {
  AUDIT_LOG,
  CONSTITUTION,
  CONSTITUTION_VERSIONS,
  DELETION_REQUESTS,
  DIRECTORY,
  DIRECTORY_INDEX,
  DIRECTORY_INDEX_COLLECTION,
  EMAIL_VERIFICATIONS,
  JOB_STATUS,
  MEMBERS,
  MENTORSHIPS,
  PASSWORD_RESETS,
  SESSIONS,
  USERS,
} from '../worker/src/model';

// Runs against the Firestore emulator: npm run test:rules starts it for the test run.
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-nkabom',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});

afterAll(() => env.cleanup());

// Every test starts from an empty database, so each one creates its collections from scratch.
beforeEach(() => env.clearFirestore());

// When the test sign-ins began, in seconds, as the ID token's auth_time gives it.
const SIGNED_IN = Math.floor(Date.now() / 1000) - 60;

// A signed-in user whose email address is verified, as every account must be (NKB-202).
function as(uid: string, claims: Record<string, unknown> = {}) {
  return env
    .authenticatedContext(uid, {
      email_verified: true,
      auth_time: SIGNED_IN,
      // An email and password sign-in, as admins must use (FR-1.9).
      firebase: { sign_in_provider: 'password' },
      ...claims,
    })
    .firestore();
}

/** A Timestamp the given number of minutes ago. */
function minutesAgo(minutes: number) {
  return Timestamp.fromMillis(Date.now() - minutes * 60_000);
}

function photoOf(uid: string) {
  return `photos/${uid}/0f8fad5b-d9cb-469f-a165-70867728950e.webp`;
}

function newProfile(overrides: Record<string, unknown> = {}, uid = 'ama') {
  return {
    firstNames: 'Ama Serwaa',
    surname: 'Mensah',
    dateOfBirth: '1998-02-29',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    photoPath: photoOf(uid),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

async function seed(path: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), path), data));
}

describe('users', () => {
  beforeEach(() =>
    seed(`${USERS}/ama`, { role: 'member', email: 'ama@example.com', createdAt: Timestamp.now() }),
  );

  it('lets a user read their own record', async () => {
    await assertSucceeds(getDoc(doc(as('ama'), USERS, 'ama')));
  });

  it("hides other users' records and the list", async () => {
    await assertFails(getDoc(doc(as('kofi'), USERS, 'ama')));
    await assertFails(getDocs(collection(as('ama'), USERS)));
  });

  it('is closed when logged out', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), USERS, 'ama')));
  });

  it('never lets a user write a record, so no one can choose their role', async () => {
    await assertFails(updateDoc(doc(as('ama'), USERS, 'ama'), { role: 'primaryAdmin' }));
    await assertFails(setDoc(doc(as('kofi'), USERS, 'kofi'), { role: 'member', email: null }));
    await assertFails(deleteDoc(doc(as('ama'), USERS, 'ama')));
  });
});

describe('members', () => {
  beforeEach(() => seed(`${MEMBERS}/ama`, { ...newProfile(), createdAt: Timestamp.now() }));

  it('lets a member read their own profile', async () => {
    await assertSucceeds(getDoc(doc(as('ama'), MEMBERS, 'ama')));
  });

  // Registration and edits go through the Worker (NKB-117), which checks every field.
  it('never lets a member create a profile directly, even a valid pending one', async () => {
    await assertFails(setDoc(doc(as('kofi'), MEMBERS, 'kofi'), newProfile({}, 'kofi')));
  });

  it('never lets a member change or delete their profile directly', async () => {
    const profile = doc(as('ama'), MEMBERS, 'ama');

    await assertFails(updateDoc(profile, { surname: 'Owusu' }));
    await assertFails(updateDoc(profile, { status: 'active' }));
    await assertFails(setDoc(profile, newProfile({ surname: 'Owusu' })));
    await assertFails(deleteDoc(profile));
  });

  it("never lets a member write another member's profile", async () => {
    await assertFails(setDoc(doc(as('kofi'), MEMBERS, 'esi'), newProfile({}, 'esi')));
    await assertFails(updateDoc(doc(as('kofi'), MEMBERS, 'ama'), { surname: 'Owusu' }));
  });

  it('is closed when logged out', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, MEMBERS, 'ama')));
    await assertFails(setDoc(doc(db, MEMBERS, 'kofi'), newProfile({}, 'kofi')));
  });

  it("hides other members' profiles and the list", async () => {
    await assertFails(getDoc(doc(as('kofi'), MEMBERS, 'ama')));
    await assertFails(getDocs(collection(as('ama'), MEMBERS)));
  });
});

describe('directory', () => {
  function entry(firstNames: string, graduationYear = 2020) {
    return {
      firstNames,
      surname: 'Mensah',
      photoPath: photoOf(firstNames.toLowerCase()),
      courseOrOccupation: 'Civil engineer',
      graduationYear,
    };
  }

  // Ama and Kofi are active, so the Worker has listed them. Esi is pending: she has a
  // profile but no directory entry.
  beforeEach(async () => {
    await seed(`${DIRECTORY}/ama`, entry('Ama'));
    await seed(`${DIRECTORY}/kofi`, entry('Kofi', 2015));
    for (const [uid, status] of [
      ['ama', 'active'],
      ['kofi', 'active'],
      ['esi', 'pending'],
    ]) {
      await seed(`${MEMBERS}/${uid}`, {
        ...newProfile({ status }, uid),
        createdAt: Timestamp.now(),
      });
    }
  });

  it("lets an active member read another member's directory entry", async () => {
    await assertSucceeds(getDoc(doc(as('ama'), DIRECTORY, 'kofi')));
  });

  it('lets an active member list and filter the directory', async () => {
    await assertSucceeds(getDocs(collection(as('ama'), DIRECTORY)));
    await assertSucceeds(
      getDocs(query(collection(as('ama'), DIRECTORY), where('graduationYear', '==', 2015))),
    );
  });

  it("never lets an active member read another member's full record", async () => {
    await assertFails(getDoc(doc(as('ama'), MEMBERS, 'kofi')));
    await assertFails(getDocs(collection(as('ama'), MEMBERS)));
    await assertFails(
      getDocs(query(collection(as('ama'), MEMBERS), where('status', '==', 'active'))),
    );
  });

  it('hides the directory from a pending member', async () => {
    await assertFails(getDoc(doc(as('esi'), DIRECTORY, 'ama')));
    await assertFails(getDocs(collection(as('esi'), DIRECTORY)));
  });

  it('hides the directory from a signed-in user without a profile', async () => {
    await assertFails(getDocs(collection(as('yaw'), DIRECTORY)));
  });

  it('is closed when logged out', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, DIRECTORY, 'ama')));
    await assertFails(getDocs(collection(db, DIRECTORY)));
  });

  it('cannot be written from the app, so no one can list themselves or add fields', async () => {
    await assertFails(setDoc(doc(as('esi'), DIRECTORY, 'esi'), entry('Esi')));
    await assertFails(updateDoc(doc(as('ama'), DIRECTORY, 'ama'), { dateOfBirth: '1998-02-28' }));
    await assertFails(updateDoc(doc(as('ama'), DIRECTORY, 'kofi'), { surname: 'Owusu' }));
    await assertFails(deleteDoc(doc(as('ama'), DIRECTORY, 'kofi')));
  });

  // The whole directory in one document (NKB-601), for the same members as the directory.
  describe('directoryIndex', () => {
    beforeEach(async () => {
      await seed(DIRECTORY_INDEX, { ama: entry('Ama'), kofi: entry('Kofi', 2015) });
    });

    it('lets an active member read it', async () => {
      await assertSucceeds(getDoc(doc(as('ama'), DIRECTORY_INDEX)));
    });

    it('hides it from a pending member, a user without a profile, and when logged out', async () => {
      await assertFails(getDoc(doc(as('esi'), DIRECTORY_INDEX)));
      await assertFails(getDoc(doc(as('yaw'), DIRECTORY_INDEX)));
      await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), DIRECTORY_INDEX)));
    });

    it('cannot be listed or written from the app', async () => {
      await assertFails(getDocs(collection(as('ama'), DIRECTORY_INDEX_COLLECTION)));
      await assertFails(setDoc(doc(as('esi'), DIRECTORY_INDEX), { esi: entry('Esi') }));
      await assertFails(updateDoc(doc(as('ama'), DIRECTORY_INDEX), { kofi: entry('Kwame') }));
      await assertFails(deleteDoc(doc(as('ama'), DIRECTORY_INDEX)));
    });
  });
});

// Admin access (NKB-204, FR-1.11): the role claim and the users record must agree.
describe('role-based access', () => {
  const roles = ['admin', 'primaryAdmin'];

  beforeEach(async () => {
    await seed(`${USERS}/ama`, { role: 'member', email: 'ama@example.com' });
    await seed(`${USERS}/efua`, { role: 'admin', email: 'efua@example.com' });
    await seed(`${USERS}/kojo`, { role: 'primaryAdmin', email: 'kojo@example.com' });
    await seed(`${MEMBERS}/ama`, { ...newProfile(), createdAt: Timestamp.now() });
    await seed(`${DIRECTORY}/kofi`, { firstNames: 'Kofi', surname: 'Owusu' });
    await seed(DIRECTORY_INDEX, { kofi: { firstNames: 'Kofi', surname: 'Owusu' } });
    // Both admins' sign-ins called the Worker a minute ago (NKB-205).
    for (const uid of ['efua', 'kojo']) {
      await seed(`${SESSIONS}/${uid}`, { signIns: { [SIGNED_IN]: minutesAgo(1) } });
    }
  });

  it.each(roles)('lets a %s read any user, member and directory entry', async (role) => {
    const uid = role === 'admin' ? 'efua' : 'kojo';
    const db = as(uid, { role });

    await assertSucceeds(getDoc(doc(db, USERS, 'ama')));
    await assertSucceeds(getDocs(collection(db, USERS)));
    await assertSucceeds(getDoc(doc(db, MEMBERS, 'ama')));
    await assertSucceeds(getDocs(collection(db, MEMBERS)));
    await assertSucceeds(getDoc(doc(db, DIRECTORY, 'kofi')));
    await assertSucceeds(getDoc(doc(db, DIRECTORY_INDEX)));
  });

  it('denies a member every admin read, even one claiming an admin role', async () => {
    for (const db of [as('ama'), as('ama', { role: 'member' }), as('ama', { role: 'admin' })]) {
      await assertFails(getDoc(doc(db, USERS, 'efua')));
      await assertFails(getDocs(collection(db, USERS)));
      await assertFails(getDoc(doc(db, MEMBERS, 'kofi')));
      await assertFails(getDocs(collection(db, MEMBERS)));
      await assertFails(getDoc(doc(db, DIRECTORY, 'kofi')));
      await assertFails(getDoc(doc(db, DIRECTORY_INDEX)));
    }
  });

  it('denies an admin whose users record no longer says admin, whatever the token claims', async () => {
    await seed(`${USERS}/efua`, { role: 'member', email: 'efua@example.com' });

    await assertFails(getDoc(doc(as('efua', { role: 'admin' }), MEMBERS, 'ama')));
    await assertFails(getDoc(doc(as('efua', { role: 'primaryAdmin' }), USERS, 'ama')));
  });

  it.each(roles)('denies a deactivated %s every admin read at once (NKB-209)', async (role) => {
    const uid = role === 'admin' ? 'efua' : 'kojo';
    await seed(`${USERS}/${uid}`, { role, email: `${uid}@example.com`, status: 'deactivated' });
    const db = as(uid, { role });

    await assertFails(getDoc(doc(db, USERS, 'ama')));
    await assertFails(getDocs(collection(db, USERS)));
    await assertFails(getDoc(doc(db, MEMBERS, 'ama')));
    await assertFails(getDocs(collection(db, MEMBERS)));
    await assertFails(getDoc(doc(db, DIRECTORY, 'kofi')));
  });

  it('lets an admin whose record says active read as before', async () => {
    await seed(`${USERS}/efua`, { role: 'admin', email: 'efua@example.com', status: 'active' });

    await assertSucceeds(getDoc(doc(as('efua', { role: 'admin' }), MEMBERS, 'ama')));
  });

  it('denies an admin record without the claim, or with an unverified email', async () => {
    await assertFails(getDoc(doc(as('efua'), MEMBERS, 'ama')));
    const unverified = env
      .authenticatedContext('efua', { email_verified: false, role: 'admin' })
      .firestore();
    await assertFails(getDoc(doc(unverified, MEMBERS, 'ama')));
  });

  it('gives an admin signed in with Google their admin reads (FR-1.9, NKB-213)', async () => {
    const db = as('efua', { role: 'admin', firebase: { sign_in_provider: 'google.com' } });
    await assertSucceeds(getDoc(doc(db, MEMBERS, 'ama')));
    await assertSucceeds(getDocs(collection(db, USERS)));
  });

  it('denies an admin who signed in any way but email and password or Google (FR-1.9)', async () => {
    for (const provider of ['facebook.com', 'custom', 'anonymous']) {
      const db = as('efua', { role: 'admin', firebase: { sign_in_provider: provider } });
      await assertFails(getDoc(doc(db, MEMBERS, 'ama')));
      await assertFails(getDocs(collection(db, USERS)));
    }
    // A member may sign in another way, and keeps their own reads.
    const member = as('ama', { firebase: { sign_in_provider: 'google.com' } });
    await assertSucceeds(getDoc(doc(member, USERS, 'ama')));
    await assertSucceeds(getDoc(doc(member, MEMBERS, 'ama')));
  });

  describe('admin session expiry (FR-1.10)', () => {
    const efua = (claims: Record<string, unknown> = {}) => as('efua', { role: 'admin', ...claims });

    it('allows an admin sign-in active up to 30 minutes ago, with a minute for the Worker', async () => {
      await seed(`${SESSIONS}/efua`, { signIns: { [SIGNED_IN]: minutesAgo(30.5) } });

      await assertSucceeds(getDoc(doc(efua(), MEMBERS, 'ama')));
    });

    it('denies an admin sign-in idle for longer', async () => {
      await seed(`${SESSIONS}/efua`, { signIns: { [SIGNED_IN]: minutesAgo(32) } });

      await assertFails(getDoc(doc(efua(), MEMBERS, 'ama')));
      await assertFails(getDocs(collection(efua(), USERS)));
    });

    it('denies an admin sign-in older than 12 hours, however active', async () => {
      const longAgo = SIGNED_IN - 12 * 3600;
      await seed(`${SESSIONS}/efua`, { signIns: { [longAgo]: minutesAgo(1) } });

      await assertFails(getDoc(doc(efua({ auth_time: longAgo }), MEMBERS, 'ama')));
    });

    it('denies a sign-in the Worker has not seen, or with no session record', async () => {
      await assertFails(getDoc(doc(efua({ auth_time: SIGNED_IN + 30 }), MEMBERS, 'ama')));
      await env.withSecurityRulesDisabled((context) =>
        deleteDoc(doc(context.firestore(), SESSIONS, 'efua')),
      );
      await assertFails(getDoc(doc(efua(), MEMBERS, 'ama')));
    });

    it('keeps a member’s own reads, which the Worker and the app expire', async () => {
      await assertSucceeds(getDoc(doc(as('ama'), USERS, 'ama')));
      await assertSucceeds(getDoc(doc(as('ama'), MEMBERS, 'ama')));
    });
  });

  it.each(roles)('lets a %s write nothing from the app', async (role) => {
    const db = as('efua', { role });

    await assertFails(updateDoc(doc(db, USERS, 'ama'), { role: 'primaryAdmin' }));
    await assertFails(setDoc(doc(db, USERS, 'new'), { role: 'admin', email: null }));
    await assertFails(deleteDoc(doc(db, USERS, 'ama')));
    await assertFails(updateDoc(doc(db, MEMBERS, 'ama'), { status: 'active' }));
    await assertFails(deleteDoc(doc(db, MEMBERS, 'ama')));
    await assertFails(setDoc(doc(db, DIRECTORY, 'efua'), { firstNames: 'Efua' }));
    await assertFails(setDoc(doc(db, 'anythingElse', 'x'), { a: 1 }));
  });
});

describe('constitution (NKB-702)', () => {
  const version = {
    version: '1.0',
    effectiveDate: '2026-12-01',
    summary: 'First version.',
    publishedByUid: 'efua',
    text: '# Article 1\nThe name.',
  };

  beforeEach(async () => {
    await seed(`${CONSTITUTION_VERSIONS}/v1`, { ...version, publishedAt: Timestamp.now() });
    await seed(`${CONSTITUTION}/current`, { current: { id: 'v1' }, versions: [{ id: 'v1' }] });
  });

  it('lets every logged-in account read it, even a member with no profile yet (FR-6.8)', async () => {
    for (const db of [as('ama'), as('kofi', { role: 'admin' })]) {
      await assertSucceeds(getDoc(doc(db, CONSTITUTION, 'current')));
      await assertSucceeds(getDoc(doc(db, CONSTITUTION_VERSIONS, 'v1')));
      await assertSucceeds(getDocs(collection(db, CONSTITUTION_VERSIONS)));
    }
  });

  it('cannot be published, edited or deleted from the app, even by a Primary Admin (FR-6.5)', async () => {
    for (const db of [as('ama'), as('efua', { role: 'primaryAdmin' })]) {
      await assertFails(setDoc(doc(db, CONSTITUTION_VERSIONS, 'v2'), version));
      await assertFails(updateDoc(doc(db, CONSTITUTION_VERSIONS, 'v1'), { text: 'Changed.' }));
      await assertFails(deleteDoc(doc(db, CONSTITUTION_VERSIONS, 'v1')));
      await assertFails(setDoc(doc(db, CONSTITUTION, 'current'), { current: { id: 'v2' } }));
      await assertFails(deleteDoc(doc(db, CONSTITUTION, 'current')));
    }
  });

  it('is hidden from an unverified address', async () => {
    const db = as('ama', { email_verified: false });
    await assertFails(getDoc(doc(db, CONSTITUTION, 'current')));
    await assertFails(getDoc(doc(db, CONSTITUTION_VERSIONS, 'v1')));
  });
});

describe('mentorships (NKB-602)', () => {
  // Ama asked Kofi to be her mentor; Yaa is neither.
  beforeEach(async () => {
    await seed(`${MENTORSHIPS}/m1`, {
      menteeUid: 'ama',
      mentorUid: 'kofi',
      message: 'Could you guide me?',
      status: 'pending',
    });
  });

  it('lets the mentee and the mentor read the request', async () => {
    await assertSucceeds(getDoc(doc(as('ama'), MENTORSHIPS, 'm1')));
    await assertSucceeds(getDoc(doc(as('kofi'), MENTORSHIPS, 'm1')));
  });

  it('lets each list only their own, by mentee or mentor', async () => {
    const mine = collection(as('ama'), MENTORSHIPS);
    await assertSucceeds(getDocs(query(mine, where('menteeUid', '==', 'ama'))));
    await assertSucceeds(
      getDocs(query(collection(as('kofi'), MENTORSHIPS), where('mentorUid', '==', 'kofi'))),
    );
    await assertFails(getDocs(mine));
    await assertFails(getDocs(query(mine, where('menteeUid', '==', 'yaa'))));
  });

  it('hides it from anyone else, and when logged out', async () => {
    await assertFails(getDoc(doc(as('yaa'), MENTORSHIPS, 'm1')));
    await assertFails(getDoc(doc(as('ama', { email_verified: false }), MENTORSHIPS, 'm1')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), MENTORSHIPS, 'm1')));
  });

  it('cannot be written from the app, so the limits cannot be skipped', async () => {
    await assertFails(
      setDoc(doc(as('ama'), MENTORSHIPS, 'm2'), {
        menteeUid: 'ama',
        mentorUid: 'yaa',
        message: 'Hi',
        status: 'pending',
      }),
    );
    await assertFails(updateDoc(doc(as('kofi'), MENTORSHIPS, 'm1'), { status: 'accepted' }));
    await assertFails(deleteDoc(doc(as('ama'), MENTORSHIPS, 'm1')));
  });
});

describe('deletionRequests (NKB-309)', () => {
  beforeEach(() =>
    seed(`${DELETION_REQUESTS}/ama`, {
      status: 'requested',
      requestedAt: Timestamp.now(),
      email: 'ama@example.com',
    }),
  );

  it('lets a member read their own request, and no one else’s', async () => {
    await assertSucceeds(getDoc(doc(as('ama'), DELETION_REQUESTS, 'ama')));
    await assertFails(getDoc(doc(as('kofi'), DELETION_REQUESTS, 'ama')));
    await assertFails(getDocs(collection(as('ama'), DELETION_REQUESTS)));
  });

  it('cannot be written from the app, so only the Worker records or cancels a request', async () => {
    await assertFails(deleteDoc(doc(as('ama'), DELETION_REQUESTS, 'ama')));
    await assertFails(setDoc(doc(as('kofi'), DELETION_REQUESTS, 'kofi'), { status: 'requested' }));
    await assertFails(getDoc(doc(as('efua', { role: 'primaryAdmin' }), DELETION_REQUESTS, 'ama')));
  });
});

describe('auditLog', () => {
  const entry = {
    actor: { uid: 'efua', name: 'Efua Asante', email: 'efua@example.com' },
    action: 'registration.approve',
    target: { type: 'member', id: 'ama' },
    details: null,
  };

  beforeEach(async () => {
    await seed(`${AUDIT_LOG}/entry1`, { ...entry, at: Timestamp.now() });
    // Efua is a Primary Admin and Kofi an admin, both signed in a minute ago (NKB-205).
    await seed(`${USERS}/efua`, { role: 'primaryAdmin', email: 'efua@example.com' });
    await seed(`${USERS}/kofi`, { role: 'admin', email: 'kofi@example.com' });
    await seed(`${SESSIONS}/efua`, { signIns: { [SIGNED_IN]: minutesAgo(1) } });
    await seed(`${SESSIONS}/kofi`, { signIns: { [SIGNED_IN]: minutesAgo(1) } });
  });

  // Even a Primary Admin cannot touch the log from the app.
  const primaryAdmin = () => as('efua', { role: 'primaryAdmin' });

  it('cannot be edited or deleted from the app', async () => {
    const existing = doc(primaryAdmin(), AUDIT_LOG, 'entry1');

    await assertFails(updateDoc(existing, { action: 'member.edit' }));
    await assertFails(setDoc(existing, { ...entry, at: serverTimestamp() }));
    await assertFails(deleteDoc(existing));
  });

  it('cannot be added to from the app', async () => {
    await assertFails(
      setDoc(doc(primaryAdmin(), AUDIT_LOG, 'entry2'), { ...entry, at: serverTimestamp() }),
    );
    await assertFails(
      setDoc(doc(as('ama'), AUDIT_LOG, 'entry2'), { ...entry, at: serverTimestamp() }),
    );
  });

  const admin = () => as('kofi', { role: 'admin' });
  const log = (db: ReturnType<typeof as>) => collection(db, AUDIT_LOG);

  it("lets any admin read it a page at a time, with the viewer's filters (NKB-406)", async () => {
    for (const db of [admin(), primaryAdmin()]) {
      await assertSucceeds(getDoc(doc(db, AUDIT_LOG, 'entry1')));
      await assertSucceeds(getDocs(query(log(db), orderBy('at', 'desc'), limit(51))));
      await assertSucceeds(
        getDocs(
          query(
            log(db),
            where('actor.uid', '==', 'efua'),
            where('action', '==', 'registration.approve'),
            where('at', '>=', Timestamp.fromMillis(0)),
            where('at', '<', Timestamp.now()),
            orderBy('at', 'desc'),
            limit(51),
          ),
        ),
      );
    }
  });

  it('refuses a query for more than 100 entries, or with no limit', async () => {
    await assertSucceeds(getDocs(query(log(admin()), limit(100))));
    await assertFails(getDocs(query(log(admin()), limit(101))));
    await assertFails(getDocs(log(admin())));
  });

  it('cannot be read by a member', async () => {
    await assertFails(getDoc(doc(as('ama'), AUDIT_LOG, 'entry1')));
    await assertFails(getDocs(query(log(as('ama')), limit(50))));
  });

  it('cannot be read by an admin whose session has ended', async () => {
    await seed(`${SESSIONS}/kofi`, { signIns: { [SIGNED_IN]: minutesAgo(32) } });

    await assertFails(getDoc(doc(admin(), AUDIT_LOG, 'entry1')));
    await assertFails(getDocs(query(log(admin()), limit(50))));
  });

  it('cannot be edited or deleted by an ordinary admin either', async () => {
    const existing = doc(admin(), AUDIT_LOG, 'entry1');

    await assertFails(updateDoc(existing, { action: 'member.edit' }));
    await assertFails(deleteDoc(existing));
  });
});

describe('jobStatus', () => {
  beforeEach(() =>
    seed(`${JOB_STATUS}/daily-sample`, { task: 'sample', status: 'failed', attempt: 4 }),
  );

  it('cannot be read or written from the app, even by a Primary Admin', async () => {
    const primaryAdmin = as('efua', { role: 'primaryAdmin' });

    await assertFails(getDoc(doc(primaryAdmin, JOB_STATUS, 'daily-sample')));
    await assertFails(updateDoc(doc(primaryAdmin, JOB_STATUS, 'daily-sample'), { status: 'ok' }));
    await assertFails(setDoc(doc(as('ama'), JOB_STATUS, 'frequent-sample'), { status: 'ok' }));
  });
});

describe('sessions', () => {
  beforeEach(() => seed(`${SESSIONS}/efua`, { signIns: { [SIGNED_IN]: minutesAgo(1) } }));

  it('cannot be read or written from the app, so no one can extend a session', async () => {
    const admin = as('efua', { role: 'admin' });

    await assertFails(getDoc(doc(admin, SESSIONS, 'efua')));
    await assertFails(setDoc(doc(admin, SESSIONS, 'efua'), { signIns: {} }));
    await assertFails(setDoc(doc(as('ama'), SESSIONS, 'ama'), { signIns: {} }));
  });
});

// The email counts the Worker keeps to limit resends (NKB-202, NKB-203).
for (const collection of [EMAIL_VERIFICATIONS, PASSWORD_RESETS]) {
  describe(collection, () => {
    beforeEach(() => seed(`${collection}/ama`, { lastSentAt: 0, day: '2026-10-31', count: 1 }));

    it('cannot be read or written from the app, even by its own account', async () => {
      await assertFails(getDoc(doc(as('ama'), collection, 'ama')));
      await assertFails(updateDoc(doc(as('ama'), collection, 'ama'), { count: 0 }));
    });
  });
}

describe('an account whose email address is not verified', () => {
  // Ama is active and listed, but has signed in with an unverified address.
  beforeEach(async () => {
    await seed(`${USERS}/ama`, { role: 'member', email: 'ama@example.com' });
    await seed(`${MEMBERS}/ama`, {
      ...newProfile({ status: 'active' }),
      createdAt: Timestamp.now(),
    });
    await seed(`${DIRECTORY}/ama`, { firstNames: 'Ama', surname: 'Mensah' });
  });

  it('cannot read anything, not even its own records (FR-1.2)', async () => {
    for (const claims of [{ email_verified: false }, { email_verified: undefined }]) {
      const db = as('ama', claims);
      await assertFails(getDoc(doc(db, USERS, 'ama')));
      await assertFails(getDoc(doc(db, MEMBERS, 'ama')));
      await assertFails(getDoc(doc(db, DIRECTORY, 'ama')));
      await assertFails(getDocs(collection(db, DIRECTORY)));
      await assertFails(getDoc(doc(db, DIRECTORY_INDEX)));
    }
  });
});

describe('logged out (FR-1.12, NKB-206)', () => {
  // Every collection the Worker keeps, each with a document in it, and one the model has not named.
  const collections = [
    USERS,
    MEMBERS,
    DIRECTORY,
    DIRECTORY_INDEX_COLLECTION,
    AUDIT_LOG,
    JOB_STATUS,
    EMAIL_VERIFICATIONS,
    PASSWORD_RESETS,
    SESSIONS,
    CONSTITUTION,
    CONSTITUTION_VERSIONS,
    DELETION_REQUESTS,
    MENTORSHIPS,
    'anything',
  ];

  beforeEach(async () => {
    for (const name of collections) {
      await seed(`${name}/ama`, { a: 1 });
    }
  });

  it('can read and write nothing, as the public pages need no data', async () => {
    const db = env.unauthenticatedContext().firestore();
    for (const name of collections) {
      await assertFails(getDoc(doc(db, name, 'ama')));
      await assertFails(getDocs(collection(db, name)));
      await assertFails(setDoc(doc(db, name, 'kofi'), { a: 1 }));
      await assertFails(updateDoc(doc(db, name, 'ama'), { a: 2 }));
      await assertFails(deleteDoc(doc(db, name, 'ama')));
    }
  });
});

describe('everything else', () => {
  it('is closed by default', async () => {
    await assertFails(setDoc(doc(as('ama'), 'anything', 'ama'), { a: 1 }));
    await assertFails(getDoc(doc(as('ama'), 'anything', 'ama')));
  });
});

describe('constitutionNotices and bulkEmails (NKB-704)', () => {
  beforeEach(async () => {
    await seed('constitutionNotices/v2', { version: '2.0' });
    await seed('bulkEmails/daily', { day: '2026-12-21', count: 3 });
  });

  it('cannot be read or written from the app, even by a Primary Admin', async () => {
    const primaryAdmin = as('efua', { role: 'primaryAdmin' });

    await assertFails(getDoc(doc(primaryAdmin, 'constitutionNotices', 'v2')));
    await assertFails(getDoc(doc(primaryAdmin, 'bulkEmails', 'daily')));
    await assertFails(setDoc(doc(primaryAdmin, 'bulkEmails', 'daily'), { count: 0 }));
    await assertFails(setDoc(doc(as('ama'), 'constitutionNotices', 'v3'), { version: '3.0' }));
  });
});
