import { isDemoProject, type Env } from './env';
import { getAccessToken } from './google';

// Firestore's REST API (v1). The emulator takes "owner" as a token that bypasses the rules, as the
// service account does on a real project.

/** A field value that stores the time Firestore commits the write, like serverTimestamp(). */
export const SERVER_TIME = Symbol('server time');

/** A value for WriteBatch.setFields that removes the field. */
export const DELETE_FIELD = Symbol('delete field');

export type Fields = Record<string, unknown>;

/** A failed Firestore call. status is Firestore's code, such as ABORTED or ALREADY_EXISTS. */
export class FirestoreError extends Error {
  constructor(
    readonly status: string,
    message: string,
  ) {
    super(message);
  }
}

export async function getDocument(env: Env, path: string): Promise<Fields | null> {
  const response = await fetch(documentUrl(env, path), { headers: await authHeaders(env) });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw await firestoreError(response, `read of ${path}`);
  }
  const document = (await response.json()) as { fields?: Record<string, FirestoreValue> };
  return decodeFields(document.fields ?? {});
}

/** The documents in a collection whose field equals value, keyed by document ID. */
export async function findDocuments(
  env: Env,
  collection: string,
  field: string,
  value: unknown,
): Promise<Map<string, Fields>> {
  const results = (await post(env, 'runQuery', `query of ${collection}`, {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: {
        fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: encodeValue(value) },
      },
    },
  })) as { document?: { name: string; fields?: Record<string, FirestoreValue> } }[];
  // Results without a document only report progress.
  return new Map(
    results.flatMap(({ document }) =>
      document ? [[document.name.split('/').pop()!, decodeFields(document.fields ?? {})]] : [],
    ),
  );
}

/** Firestore's limit on the values in one IN filter. */
export const MAX_IN_VALUES = 30;

/**
 * The documents in a collection whose field equals any of values, keyed by document ID: one
 * query per MAX_IN_VALUES values rather than one per value, so a long list stays within the
 * Worker's limit on outgoing requests.
 */
export async function findDocumentsIn(
  env: Env,
  collection: string,
  field: string,
  values: readonly unknown[],
): Promise<Map<string, Fields>> {
  const unique = [...new Set(values)];
  const chunks = Array.from({ length: Math.ceil(unique.length / MAX_IN_VALUES) }, (_, i) =>
    unique.slice(i * MAX_IN_VALUES, (i + 1) * MAX_IN_VALUES),
  );
  const pages = await Promise.all(
    chunks.map(
      async (chunk) =>
        (await post(env, 'runQuery', `query of ${collection}`, {
          structuredQuery: {
            from: [{ collectionId: collection }],
            where: {
              fieldFilter: {
                field: { fieldPath: field },
                op: 'IN',
                value: { arrayValue: { values: chunk.map(encodeValue) } },
              },
            },
          },
        })) as { document?: { name: string; fields?: Record<string, FirestoreValue> } }[],
    ),
  );
  return new Map(
    pages
      .flat()
      .flatMap(({ document }) =>
        document ? [[document.name.split('/').pop()!, decodeFields(document.fields ?? {})]] : [],
      ),
  );
}

/**
 * Several documents in one request, in the order given, null for a missing one. With fields, only
 * those fields are read, which keeps the answer small for a large document; each is still one
 * read.
 */
export function getDocuments(
  env: Env,
  paths: string[],
  fields?: string[],
): Promise<(Fields | null)[]> {
  return batchGet(env, paths, undefined, fields);
}

/**
 * A document as the REST API gives it: its path, such as members/ama, and its fields still in
 * Firestore's typed form. Backups keep this form, so a restore writes back exactly what was read,
 * timestamps and whole numbers included.
 */
export interface RawDocument {
  path: string;
  fields: Record<string, FirestoreValue>;
}

/** The top-level collections, in name order. */
export async function listCollections(env: Env): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = (await post(env, 'listCollectionIds', 'list of collections', {
      pageSize: 100,
      ...(pageToken && { pageToken }),
    })) as { collectionIds?: string[]; nextPageToken?: string };
    ids.push(...(page.collectionIds ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return ids.sort();
}

/** One page of a collection's documents, in path order, and the token for the next page. */
export async function listDocumentsPage(
  env: Env,
  collection: string,
  pageSize: number,
  pageToken?: string,
): Promise<{ documents: RawDocument[]; nextPageToken?: string }> {
  const query = new URLSearchParams({ pageSize: String(pageSize) });
  if (pageToken) {
    query.set('pageToken', pageToken);
  }
  const response = await fetch(`${documentUrl(env, collection)}?${query}`, {
    headers: await authHeaders(env),
  });
  if (!response.ok) {
    throw await firestoreError(response, `list of ${collection}`);
  }
  const page = (await response.json()) as { documents?: RestDocument[]; nextPageToken?: string };
  return {
    documents: (page.documents ?? []).map(rawDocument),
    ...(page.nextPageToken && { nextPageToken: page.nextPageToken }),
  };
}

/**
 * Up to limit documents of a collection in order of a timestamp field, starting after the given
 * document; ties are broken by path, so each document comes exactly once.
 */
export async function listDocumentsAfter(
  env: Env,
  collection: string,
  field: string,
  after: { time: string; path: string } | null,
  limit: number,
): Promise<RawDocument[]> {
  const results = (await post(env, 'runQuery', `query of ${collection}`, {
    structuredQuery: {
      from: [{ collectionId: collection }],
      orderBy: [
        { field: { fieldPath: field }, direction: 'ASCENDING' },
        { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
      ],
      ...(after && {
        startAt: {
          values: [
            { timestampValue: after.time },
            { referenceValue: documentName(env, after.path) },
          ],
          before: false,
        },
      }),
      limit,
    },
  })) as { document?: RestDocument }[];
  return results.flatMap(({ document }) => (document ? [rawDocument(document)] : []));
}

interface RestDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function rawDocument({ name, fields }: RestDocument): RawDocument {
  return { path: name.split('/documents/')[1], fields: fields ?? {} };
}

type Write =
  | { op: 'create' | 'set' | 'update' | 'setFields'; path: string; data: Fields }
  | { op: 'delete'; path: string };

/** Writes for one commit, which applies all of them or none. Field names must be plain words. */
export class WriteBatch {
  readonly writes: Write[] = [];

  /** A new document. The commit fails with ALREADY_EXISTS if the document is there. */
  create(path: string, data: Fields): void {
    this.writes.push({ op: 'create', path, data });
  }

  /** Replaces the document, or creates it. */
  set(path: string, data: Fields): void {
    this.writes.push({ op: 'set', path, data });
  }

  /** Changes only the given fields. The commit fails with NOT_FOUND if the document is missing. */
  update(path: string, data: Fields): void {
    this.writes.push({ op: 'update', path, data });
  }

  delete(path: string): void {
    this.writes.push({ op: 'delete', path });
  }

  /**
   * Sets the given fields, or removes those given DELETE_FIELD, leaving the document's other
   * fields as they are, and creates the document if it is missing. Unlike the other writes, a
   * field name may be any text, such as a user ID, as each is quoted (fieldPath).
   */
  setFields(path: string, data: Fields): void {
    this.writes.push({ op: 'setFields', path, data });
  }
}

/** A read-write transaction: Firestore locks what it reads until the writes commit. */
export class Transaction extends WriteBatch {
  constructor(
    private readonly env: Env,
    readonly id: string,
  ) {
    super();
  }

  /** The documents as they are now, in the order given, null for a missing one. */
  getAll(...paths: string[]): Promise<(Fields | null)[]> {
    return batchGet(this.env, paths, this.id);
  }

  /**
   * The documents in a collection whose field equals value, keyed by document ID, as
   * findDocuments gives them. Transactions are serializable, so a document added meanwhile that
   * the query would have found makes one of the two transactions run again.
   */
  async find(collection: string, field: string, value: unknown): Promise<Map<string, Fields>> {
    const results = (await post(this.env, 'runQuery', `query of ${collection}`, {
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: encodeValue(value) },
        },
      },
      transaction: this.id,
    })) as { document?: RestDocument }[];
    return new Map(
      results.flatMap(({ document }) =>
        document ? [[document.name.split('/').pop()!, decodeFields(document.fields ?? {})]] : [],
      ),
    );
  }

  /**
   * Every document in a collection, keyed by document ID, in one query: for a small collection
   * only, as the whole answer is read at once. Each document is one read.
   */
  async list(collection: string): Promise<Map<string, Fields>> {
    const results = (await post(this.env, 'runQuery', `query of ${collection}`, {
      structuredQuery: { from: [{ collectionId: collection }] },
      transaction: this.id,
    })) as { document?: RestDocument }[];
    return new Map(
      results.flatMap(({ document }) =>
        document ? [[document.name.split('/').pop()!, decodeFields(document.fields ?? {})]] : [],
      ),
    );
  }
}

async function batchGet(
  env: Env,
  paths: string[],
  transaction?: string,
  fields?: string[],
): Promise<(Fields | null)[]> {
  if (paths.length === 0) {
    return [];
  }
  const results = (await post(env, 'batchGet', `read of ${paths.join(', ')}`, {
    documents: paths.map((path) => documentName(env, path)),
    ...(transaction && { transaction }),
    ...(fields && { mask: { fieldPaths: fields.map(fieldPath) } }),
  })) as { found?: { name: string; fields?: Record<string, FirestoreValue> } }[];
  // batchGet may answer in any order.
  const documents = new Map(
    results.flatMap(({ found }) => (found ? [[found.name, found.fields ?? {}] as const] : [])),
  );
  return paths.map((path) => {
    const fields = documents.get(documentName(env, path));
    return fields ? decodeFields(fields) : null;
  });
}

export async function commit(env: Env, batch: WriteBatch, transaction?: string): Promise<void> {
  await post(env, 'commit', `write of ${batch.writes.map(({ path }) => path).join(', ')}`, {
    writes: batch.writes.map((write) => encodeWrite(env, write)),
    ...(transaction && { transaction }),
  });
}

const MAX_ATTEMPTS = 5;

/**
 * Runs update in a transaction and commits the writes it adds, all of them or none. Do every read
 * before the first write. Firestore aborts a transaction that clashes with another, and then
 * update runs again from the start, so it must not have other side effects.
 */
export async function runTransaction<T>(
  env: Env,
  update: (tx: Transaction) => Promise<T>,
): Promise<T> {
  let retryTransaction: string | undefined;
  for (let attempt = 1; ; attempt++) {
    const { transaction } = (await post(env, 'beginTransaction', 'transaction start', {
      options: { readWrite: retryTransaction ? { retryTransaction } : {} },
    })) as { transaction: string };
    const tx = new Transaction(env, transaction);

    let result: T;
    try {
      result = await update(tx);
    } catch (error) {
      // Firestore holds the locks until the transaction ends, so end it now.
      await post(env, 'rollback', 'rollback', { transaction }).catch(() => undefined);
      throw error;
    }
    try {
      await commit(env, tx, transaction);
      return result;
    } catch (error) {
      if (
        !(error instanceof FirestoreError && error.status === 'ABORTED') ||
        attempt >= MAX_ATTEMPTS
      ) {
        throw error;
      }
      retryTransaction = transaction;
    }
  }
}

function encodeWrite(env: Env, write: Write): unknown {
  const name = documentName(env, write.path);
  if (write.op === 'delete') {
    return { delete: name };
  }
  if (write.op === 'setFields') {
    // A field in the mask but not in the fields is removed. No precondition, so the document is
    // created if it is missing.
    const values = Object.entries(write.data).filter(([, value]) => value !== DELETE_FIELD);
    return {
      update: { name, fields: encodeFields(Object.fromEntries(values)) },
      updateMask: { fieldPaths: Object.keys(write.data).map(fieldPath) },
    };
  }
  const entries = Object.entries(write.data);
  const values = Object.fromEntries(entries.filter(([, value]) => value !== SERVER_TIME));
  const times = entries.filter(([, value]) => value === SERVER_TIME).map(([field]) => field);
  return {
    update: { name, fields: encodeFields(values) },
    ...(write.op === 'update' && { updateMask: { fieldPaths: Object.keys(values) } }),
    ...(write.op !== 'set' && { currentDocument: { exists: write.op === 'update' } }),
    ...(times.length > 0 && {
      updateTransforms: times.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })),
    }),
  };
}

/**
 * A field name as a field path: quoted in backticks, so a name that is not a plain word, such as
 * a user ID starting with a digit, is still one field.
 */
export function fieldPath(field: string): string {
  return `\`${field.replace(/[\\`]/g, '\\$&')}\``;
}

async function post(env: Env, method: string, what: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${databaseUrl(env)}/documents:${method}`, {
    method: 'POST',
    headers: { ...(await authHeaders(env)), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw await firestoreError(response, what);
  }
  return response.json();
}

async function firestoreError(response: Response, what: string): Promise<FirestoreError> {
  const text = await response.text();
  let status = String(response.status);
  try {
    status = (JSON.parse(text) as { error: { status: string } }).error.status ?? status;
  } catch {
    // Not Firestore's JSON error, so keep the HTTP status.
  }
  return new FirestoreError(status, `Firestore ${what} failed: ${response.status} ${text}`);
}

function databaseUrl(env: Env): string {
  const base =
    env.FIRESTORE_EMULATOR_HOST && isDemoProject(env)
      ? `http://${env.FIRESTORE_EMULATOR_HOST}/v1`
      : 'https://firestore.googleapis.com/v1';
  return `${base}/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)`;
}

function documentUrl(env: Env, path: string): string {
  const segments = path.split('/').map(encodeURIComponent).join('/');
  return `${databaseUrl(env)}/documents/${segments}`;
}

function documentName(env: Env, path: string): string {
  return `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
}

async function authHeaders(env: Env): Promise<Record<string, string>> {
  if (env.FIRESTORE_EMULATOR_HOST && isDemoProject(env)) {
    return { Authorization: 'Bearer owner' };
  }
  if (!env.GOOGLE_SERVICE_ACCOUNT) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT is not set');
  }
  return { Authorization: `Bearer ${await getAccessToken(env.GOOGLE_SERVICE_ACCOUNT)}` };
}

// A Firestore value is an object with one key naming its type.
export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { bytesValue: string }
  | { referenceValue: string }
  | { geoPointValue: { latitude: number; longitude: number } }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function decodeFields(fields: Record<string, FirestoreValue>): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]),
  );
}

// Timestamps become Dates and integers numbers; member data has no integers beyond 2^53.
export function decodeValue(value: FirestoreValue): unknown {
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('timestampValue' in value) return new Date(value.timestampValue);
  if ('stringValue' in value) return value.stringValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
  return decodeFields(value.mapValue.fields ?? {});
}

export function encodeFields(fields: Fields): Record<string, FirestoreValue> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, encodeValue(value)]),
  );
}

// The reverse of decodeValue. Whole numbers are stored as integers, so the rules and queries see
// a graduation year as an int.
export function encodeValue(value: unknown): FirestoreValue {
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') return { mapValue: { fields: encodeFields(value as Fields) } };
  throw new Error(`Firestore cannot store a ${typeof value}`);
}
