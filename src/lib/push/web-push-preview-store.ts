import { E2eeError } from "@/lib/e2ee/errors";
import { PushFailure } from "./failures";

export const WEB_PUSH_PREVIEW_DB_NAME = "dividimos-push-preview";
export const WEB_PUSH_PREVIEW_DB_VERSION = 1;
export const WEB_PUSH_PREVIEW_ACTIVE_STORE = "active";
export const WEB_PUSH_PREVIEW_KEYS_STORE = "keys";

export type WebPushPreviewActiveRecord = { namespace: string; userId: string; enabled: boolean };
export type WebPushPreviewKeyRecord = {
  namespace: string;
  userId: string;
  groupId: string;
  epoch: number;
  key: CryptoKey;
};
export type WebPushPreviewSessionState = WebPushPreviewActiveRecord;

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAMESPACE_MAX_CHARS = 512;

let cachedDatabase: IDBDatabase | null = null;

function requireIndexedDb(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) throw new PushFailure("unsupported");
  return factory;
}

function assertAccountScope(input: { namespace: string; userId: string }): void {
  if (
    typeof input.namespace !== "string" ||
    input.namespace.length < 1 ||
    input.namespace.length > NAMESPACE_MAX_CHARS
  ) {
    throw new E2eeError("malformed", "namespace must be 1 to 512 characters");
  }
  if (typeof input.userId !== "string" || !CANONICAL_UUID.test(input.userId)) {
    throw new E2eeError("malformed", "user id must be a canonical lowercase uuid");
  }
}

function isNonextractableAesKey(key: unknown): key is CryptoKey {
  return (
    typeof CryptoKey === "function" &&
    key instanceof CryptoKey &&
    key.type === "secret" &&
    !key.extractable &&
    key.algorithm.name === "AES-GCM"
  );
}

function isActiveRecord(value: unknown): value is WebPushPreviewActiveRecord {
  if (typeof value !== "object" || value === null) return false;
  return (
    "namespace" in value &&
    typeof value.namespace === "string" &&
    "userId" in value &&
    typeof value.userId === "string" &&
    "enabled" in value &&
    typeof value.enabled === "boolean"
  );
}

function isStoredPreviewKey(value: unknown): value is WebPushPreviewKeyRecord {
  if (typeof value !== "object" || value === null) return false;
  return (
    "namespace" in value &&
    typeof value.namespace === "string" &&
    "userId" in value &&
    typeof value.userId === "string" &&
    "groupId" in value &&
    typeof value.groupId === "string" &&
    "epoch" in value &&
    Number.isSafeInteger(value.epoch) &&
    "key" in value &&
    isNonextractableAesKey(value.key)
  );
}

function awaitRequest<T>(request: IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("indexeddb request failed"));
  return promise;
}

export function openWebPushPreviewDatabase(): Promise<IDBDatabase> {
  if (cachedDatabase) return Promise.resolve(cachedDatabase);
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = requireIndexedDb().open(WEB_PUSH_PREVIEW_DB_NAME, WEB_PUSH_PREVIEW_DB_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(WEB_PUSH_PREVIEW_ACTIVE_STORE)) {
      database.createObjectStore(WEB_PUSH_PREVIEW_ACTIVE_STORE, { keyPath: ["namespace", "userId"] });
    }
    if (!database.objectStoreNames.contains(WEB_PUSH_PREVIEW_KEYS_STORE)) {
      database.createObjectStore(WEB_PUSH_PREVIEW_KEYS_STORE, {
        keyPath: ["namespace", "userId", "groupId", "epoch"],
      });
    }
  };
  request.onsuccess = () => {
    const database = request.result;
    database.onversionchange = () => {
      database.close();
      if (cachedDatabase === database) cachedDatabase = null;
    };
    cachedDatabase = database;
    resolve(database);
  };
  request.onerror = () => reject(request.error ?? new Error("failed to open the push preview database"));
  return promise;
}

type StorePair = { active: IDBObjectStore; keys: IDBObjectStore };

function runTransaction<T>(mode: IDBTransactionMode, task: (stores: StorePair) => Promise<T>): Promise<T> {
  return openWebPushPreviewDatabase().then((database) => {
    const transaction = database.transaction([WEB_PUSH_PREVIEW_ACTIVE_STORE, WEB_PUSH_PREVIEW_KEYS_STORE], mode);
    const stores: StorePair = {
      active: transaction.objectStore(WEB_PUSH_PREVIEW_ACTIVE_STORE),
      keys: transaction.objectStore(WEB_PUSH_PREVIEW_KEYS_STORE),
    };
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    let settled = false;
    let outcome: { value: T } | null = null;
    transaction.oncomplete = () => {
      if (outcome) resolve(outcome.value);
      else reject(new Error("indexeddb transaction completed without a result"));
    };
    transaction.onabort = () => {
      if (settled) return;
      settled = true;
      reject(transaction.error ?? new Error("indexeddb transaction aborted"));
    };
    transaction.onerror = () => {
      if (settled) return;
      settled = true;
      reject(transaction.error ?? new Error("indexeddb transaction failed"));
    };
    task(stores).then(
      (value) => {
        outcome = { value };
      },
      (error) => {
        settled = true;
        reject(error);
      },
    );
    return promise;
  });
}

function deleteKeysWhere(keys: IDBObjectStore, matches: (record: unknown) => boolean): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const request = keys.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      resolve();
      return;
    }
    if (matches(cursor.value)) {
      const deleteRequest = cursor.delete();
      deleteRequest.onerror = () => reject(deleteRequest.error ?? new Error("indexeddb delete failed"));
    }
    cursor.continue();
  };
  request.onerror = () => reject(request.error ?? new Error("indexeddb cursor failed"));
  return promise;
}

function isAccountKeyRecord(
  value: unknown,
  namespace: string,
  userId: string,
): value is { namespace: string; userId: string } {
  if (typeof value !== "object" || value === null) return false;
  return (
    "namespace" in value && value.namespace === namespace && "userId" in value && value.userId === userId
  );
}

export async function closeWebPushPreviewSession(input: {
  namespace: string;
  userId: string;
}): Promise<void> {
  assertAccountScope(input);
  const { namespace, userId } = input;
  await runTransaction("readwrite", async ({ active, keys }) => {
    active.delete([namespace, userId]);
    await deleteKeysWhere(keys, (record) => isAccountKeyRecord(record, namespace, userId));
  });
}

export async function readWebPushPreviewSession(input: {
  namespace: string;
  userId: string;
}): Promise<WebPushPreviewSessionState | null> {
  assertAccountScope(input);
  const record = await runTransaction("readonly", ({ active }) =>
    awaitRequest<unknown>(active.get([input.namespace, input.userId])),
  );
  return isActiveRecord(record)
    ? { namespace: record.namespace, userId: record.userId, enabled: record.enabled }
    : null;
}

export async function readWebPushPreviewOpening(input: {
  namespace: string;
  userId: string;
  groupId: string;
  epoch: number;
}): Promise<{ active: WebPushPreviewSessionState | null; key: CryptoKey | null }> {
  assertAccountScope(input);
  if (!CANONICAL_UUID.test(input.groupId)) {
    throw new E2eeError("malformed", "group id must be a canonical lowercase uuid");
  }
  if (!Number.isSafeInteger(input.epoch) || input.epoch < 1) {
    throw new E2eeError("malformed", "epoch must be a positive integer");
  }
  return runTransaction("readonly", (stores) => {
    const activeRequest = stores.active.get([input.namespace, input.userId]);
    const keyRequest = stores.keys.get([input.namespace, input.userId, input.groupId, input.epoch]);
    return Promise.all([awaitRequest<unknown>(activeRequest), awaitRequest<unknown>(keyRequest)]).then(
      ([activeValue, keyValue]) => ({
        active: isActiveRecord(activeValue)
          ? { namespace: activeValue.namespace, userId: activeValue.userId, enabled: activeValue.enabled }
          : null,
        key: isStoredPreviewKey(keyValue) ? keyValue.key : null,
      }),
    );
  });
}

export type WebPushPreviewKeyEntry = { groupId: string; epoch: number; key: CryptoKey };

function isWantedKeyRecord(value: unknown, wanted: ReadonlyMap<string, WebPushPreviewKeyEntry>): boolean {
  if (typeof value !== "object" || value === null) return false;
  return (
    "groupId" in value &&
    typeof value.groupId === "string" &&
    "epoch" in value &&
    typeof value.epoch === "number" &&
    wanted.has(`${value.groupId}:${value.epoch}`)
  );
}

/**
 * Makes `keys` the complete set of this account's preview keys and enables its session.
 * New rows and removal of stale rows commit in one transaction, so a push never reads a
 * half-replaced set. A batch with any invalid entry writes nothing.
 */
export async function replaceWebPushPreviewKeys(input: {
  namespace: string;
  userId: string;
  keys: ReadonlyArray<WebPushPreviewKeyEntry>;
}): Promise<void> {
  assertAccountScope(input);
  const { namespace, userId } = input;
  const wanted = new Map<string, WebPushPreviewKeyEntry>();
  for (const entry of input.keys) {
    if (!CANONICAL_UUID.test(entry.groupId)) {
      throw new E2eeError("malformed", "group id must be a canonical lowercase uuid");
    }
    if (!Number.isSafeInteger(entry.epoch) || entry.epoch < 1) {
      throw new E2eeError("malformed", "epoch must be a positive integer");
    }
    if (!isNonextractableAesKey(entry.key)) {
      throw new E2eeError("malformed", "preview key must be a nonextractable AES-GCM secret key");
    }
    wanted.set(`${entry.groupId}:${entry.epoch}`, entry);
  }
  await runTransaction("readwrite", async ({ active, keys }) => {
    active.put({ namespace, userId, enabled: true });
    for (const entry of wanted.values()) {
      keys.put({ namespace, userId, groupId: entry.groupId, epoch: entry.epoch, key: entry.key });
    }
    await deleteKeysWhere(
      keys,
      (record) => isAccountKeyRecord(record, namespace, userId) && !isWantedKeyRecord(record, wanted),
    );
  });
}

export function __resetWebPushPreviewStoreForTests(): void {
  cachedDatabase = null;
}
