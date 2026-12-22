import type { Env } from './env';
import { FIREBASE_UID } from './firebase-auth';
import {
  DELETE_FIELD,
  type Fields,
  getDocuments,
  runTransaction,
  SERVER_TIME,
  type WriteBatch,
} from './firestore';
import { HttpError, json, readJson } from './http';
import {
  DIRECTORY,
  DIRECTORY_FIELDS,
  DIRECTORY_INDEX,
  DIRECTORY_INDEX_BUILT,
  type DirectoryEntry,
  type MemberProfile,
} from './model';
import { DOWNLOAD_URL_SECONDS, signDownload } from './photos';
import { isAdmin } from './roles';
import type { Task } from './tasks';
import type { Account } from './users';

/**
 * The directory entry for a profile: only the FR-5.2 fields, and only for an active member. Null
 * means the member must not be in the directory (no profile, or pending, rejected or deactivated).
 */
export function directoryEntry(profile: MemberProfile | null): DirectoryEntry | null {
  if (profile?.status !== 'active') {
    return null;
  }
  return Object.fromEntries(
    DIRECTORY_FIELDS.map((field) => [field, profile[field]]),
  ) as unknown as DirectoryEntry;
}

// Same fields and values. An entry holding any other field, such as one added by hand, differs,
// so the sync replaces it.
function sameEntry(a: DirectoryEntry, b: Fields | null): boolean {
  return (
    b !== null &&
    Object.keys(b).length === DIRECTORY_FIELDS.length &&
    DIRECTORY_FIELDS.every((field) => a[field] === b[field])
  );
}

/**
 * Keeps directory/{uid} and the member's place in directoryIndex/all in step with their profile
 * (NKB-111, NKB-601): lists the member once they are active, copies changes to the listed fields,
 * and removes them otherwise. Call it in the transaction that writes the profile, with the
 * profile as that write leaves it (null if deleted) and the entry as read in the same
 * transaction, so the two can never disagree. The index is written only with the entry, field by
 * field, so it needs no read of its own: a transaction reading it would clash with every other
 * member's change.
 */
export function syncDirectory(
  tx: WriteBatch,
  uid: string,
  profile: MemberProfile | null,
  listed: Fields | null,
): void {
  const path = `${DIRECTORY}/${uid}`;
  const entry = directoryEntry(profile);
  if (!entry) {
    if (listed) {
      tx.delete(path);
      tx.setFields(DIRECTORY_INDEX, { [uid]: DELETE_FIELD });
    }
  } else if (!sameEntry(entry, listed)) {
    // set, not update, so the entry never keeps a field the profile no longer has.
    tx.set(path, entry);
    tx.setFields(DIRECTORY_INDEX, { [uid]: entry });
  }
}

/** Takes a deleted account's entry out of the index, in the batch that deletes the account. */
export function unlistFromIndex(batch: WriteBatch, uid: string): void {
  batch.setFields(DIRECTORY_INDEX, { [uid]: DELETE_FIELD });
}

/**
 * Builds directoryIndex/all from the whole directory if it has never been built, as when it is
 * first deployed, or after someone deletes it to have it built again: a task in the daily schedule
 * (NKB-118). Every change to the directory updates the index with it (syncDirectory), so once
 * built it stays right, and the daily check reads only the field saying when it was built: one
 * read. Building reads the directory and writes the index in one transaction, so a member changed
 * meanwhile waits for it or makes it run again. It costs one read a member, and its CPU grows with
 * the directory: about 5 ms for 1,000 members, within the free plan's 10 ms.
 */
export const directoryIndexTask: Task = {
  name: 'buildDirectoryIndex',
  run: async (env) => {
    const [built] = await getDocuments(env, [DIRECTORY_INDEX], [DIRECTORY_INDEX_BUILT]);
    if (built?.[DIRECTORY_INDEX_BUILT]) {
      return;
    }
    const count = await runTransaction(env, async (tx) => {
      const directory = await tx.list(DIRECTORY);
      tx.set(DIRECTORY_INDEX, {
        ...Object.fromEntries([...directory].map(([uid, entry]) => [uid, pickEntry(entry)])),
        [DIRECTORY_INDEX_BUILT]: SERVER_TIME,
      });
      return directory.size;
    });
    console.log('Directory index built', { members: count });
  },
};

// Only the listed fields of a stored entry, so the index never copies a field added by hand.
function pickEntry(entry: Fields): Fields {
  return Object.fromEntries(DIRECTORY_FIELDS.map((field) => [field, entry[field]]));
}

/** The most photo links one call gives: more than a page of the directory shows. */
export const MAX_PHOTO_LINKS = 50;

/**
 * POST /v1/directory/photo-urls with { uids }: 10-minute links for the photos of the given
 * members in the mentor directory (FR-5.2, NKB-601), keyed by user ID. Only for an approved
 * member, who has a directory entry of their own, or an admin, as the rules allow the directory
 * to them. A member not in the directory, such as one deactivated since the page was read, gets
 * no link. One read per member asked for, and one for the caller.
 */
export async function getDirectoryPhotoUrls(
  request: Request,
  env: Env,
  account: Account,
): Promise<Response> {
  const { uids } = await readJson(request);
  if (
    !Array.isArray(uids) ||
    uids.length > MAX_PHOTO_LINKS ||
    !uids.every((uid) => typeof uid === 'string' && FIREBASE_UID.test(uid))
  ) {
    throw new HttpError(400, `Ask for up to ${MAX_PHOTO_LINKS} members by user ID`);
  }
  const wanted = [...new Set(uids as string[])];
  const admin = isAdmin(account);
  const paths = [...(admin ? [] : [account.uid]), ...wanted].map((uid) => `${DIRECTORY}/${uid}`);
  const found = await getDocuments(env, paths);
  if (!admin && !found.shift()) {
    throw new HttpError(403, 'The directory is for approved members');
  }

  const origin = new URL(request.url).origin;
  const urls: Record<string, string> = {};
  await Promise.all(
    wanted.map(async (uid, i) => {
      const photoPath = found[i]?.['photoPath'];
      if (typeof photoPath === 'string' && photoPath !== '') {
        urls[uid] = await signDownload(env, origin, photoPath);
      }
    }),
  );
  return json({ urls, expiresIn: DOWNLOAD_URL_SECONDS });
}
