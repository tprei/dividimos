import { CryptoError } from "@/shared/kernel/crypto-error";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import * as z from "zod/mini";

const DB_VERSION = 1;
const DEVICE_STORE = "device";
export const ACCOUNT_STORE = "account";
export const EPOCHS_STORE = "epochs";
export const PINS_STORE = "pins";
export const VERIFICATION_STORE = "verification";
export const HANDOVER_STORE = "handover";
export const APPROVAL_STORE = "approval";
const DEVICE_KEY_ID = "device";

export const Bytes = z.instanceof(Uint8Array);

export type StoredAccount = { userId: string; generation: number; sealedBundle: Uint8Array; superseded: boolean };
export type StoredHandover = { userId: string; deviceId: string; expectedGeneration: number; sealedBundle: Uint8Array };
export type StoredApproval = {
  userId: string;
  requestId: string;
  expiresAt: string;
  ephemeralPublicRaw: Uint8Array;
  sealed: Uint8Array;
};

type OwnerHandles = {
  chain: Promise<unknown>;
  deviceKey: Promise<CryptoKey> | null;
  database: IDBDatabase | null;
  wipeBlocked: boolean;
};

const handlesByOwner = new Map<string, OwnerHandles>();

function handlesFor(ownerId: string): OwnerHandles {
  let handles = handlesByOwner.get(ownerId);
  if (!handles) {
    handles = { chain: Promise.resolve(), deviceKey: null, database: null, wipeBlocked: false };
    handlesByOwner.set(ownerId, handles);
  }
  return handles;
}

// Every exported operation runs under its owner's chain, including
// wipeKeystore, so operations never interleave for one account: an in-flight
// write always lands before that account's database is deleted and can never
// resurrect keys after a wipe.
export function runExclusive<T>(ownerId: string, operation: () => Promise<T>): Promise<T> {
  const handles = handlesFor(ownerId);
  const result = handles.chain.then(operation, operation);
  handles.chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function requireIndexedDb(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) {
    throw new CryptoError("unsupported", "IndexedDB is not available");
  }
  return factory;
}

function databaseName(ownerId: string): string {
  return `dividimos-keys:${getSupabaseStorageNamespace()}:${encodeURIComponent(ownerId)}`;
}

export function requireOwnerId(ownerId: string): void {
  if (typeof ownerId !== "string" || ownerId === "") {
    throw new CryptoError("malformed", "owner id must be a non-empty string");
  }
}

export function requirePositiveInteger(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new CryptoError("malformed", `${name} must be a positive integer`);
  }
}

export function connect(ownerId: string): Promise<IDBDatabase> {
  const handles = handlesFor(ownerId);
  if (handles.wipeBlocked) {
    return Promise.reject(
      new CryptoError("locked", "the account keystore is still being removed; close the other tab and try again"),
    );
  }
  if (handles.database) return Promise.resolve(handles.database);
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = requireIndexedDb().open(databaseName(ownerId), DB_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    database.createObjectStore(DEVICE_STORE);
    database.createObjectStore(ACCOUNT_STORE, { keyPath: "userId" });
    database.createObjectStore(EPOCHS_STORE);
    database.createObjectStore(PINS_STORE, { keyPath: "userId" });
    database.createObjectStore(VERIFICATION_STORE);
    database.createObjectStore(HANDOVER_STORE, { keyPath: "userId" });
    database.createObjectStore(APPROVAL_STORE, { keyPath: "userId" });
  };
  request.onsuccess = () => {
    const database = request.result;
    database.onversionchange = () => {
      database.close();
      if (handles.database === database) {
        handles.database = null;
        handles.deviceKey = null;
      }
    };
    handles.database = database;
    resolve(database);
  };
  request.onerror = () => reject(request.error ?? new CryptoError("malformed", "failed to open the keystore database"));
  return promise;
}

export function readValue(database: IDBDatabase, storeName: string, key: string): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const request = database.transaction(storeName, "readonly").objectStore(storeName).get(key);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new CryptoError("malformed", "keystore read failed"));
  return promise;
}

export function readAllKeys(database: IDBDatabase, storeName: string): Promise<IDBValidKey[]> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBValidKey[]>();
  const request = database.transaction(storeName, "readonly").objectStore(storeName).getAllKeys();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new CryptoError("malformed", "keystore read failed"));
  return promise;
}

export function awaitTransaction(transaction: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error ?? new CryptoError("malformed", "keystore transaction failed"));
  transaction.onabort = () => reject(transaction.error ?? new CryptoError("malformed", "keystore transaction aborted"));
  return promise;
}

export function writeValue(database: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(value, key);
  return awaitTransaction(transaction);
}

export function writeRow(
  database: IDBDatabase,
  storeName: string,
  row: StoredAccount | StoredHandover | StoredApproval,
): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(row);
  return awaitTransaction(transaction);
}

export function deleteRow(database: IDBDatabase, storeName: string, key: string): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).delete(key);
  return awaitTransaction(transaction);
}

export function parseOwnedRecord<S extends z.ZodMiniType<{ userId: string }>>(
  schema: S,
  stored: unknown,
  userId: string,
  name: string,
): z.output<S> {
  const row = schema.safeParse(stored);
  if (!row.success) {
    throw new CryptoError("malformed", `${name} record is malformed`);
  }
  if (row.data.userId !== userId) {
    throw new CryptoError("malformed", `${name} record does not match its key`);
  }
  return row.data;
}

export function deviceKey(ownerId: string): Promise<CryptoKey> {
  const handles = handlesFor(ownerId);
  if (!handles.deviceKey) {
    handles.deviceKey = loadOrCreateDeviceKey(ownerId).catch((error: unknown) => {
      handles.deviceKey = null;
      throw error;
    });
  }
  return handles.deviceKey;
}

async function loadOrCreateDeviceKey(ownerId: string): Promise<CryptoKey> {
  const database = await connect(ownerId);
  const stored = await readValue(database, DEVICE_STORE, DEVICE_KEY_ID);
  if (stored !== undefined) {
    if (!(stored instanceof CryptoKey)) {
      throw new CryptoError("malformed", "device record is not a CryptoKey");
    }
    return stored;
  }
  const generated = await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  return claimDeviceKey(database, generated);
}

// Another tab may store a device key between our read and this transaction;
// whichever key wins the write transaction is the one every record must use.
function claimDeviceKey(database: IDBDatabase, generated: CryptoKey): Promise<CryptoKey> {
  const { promise, resolve, reject } = Promise.withResolvers<CryptoKey>();
  const transaction = database.transaction(DEVICE_STORE, "readwrite");
  const store = transaction.objectStore(DEVICE_STORE);
  const existing = store.get(DEVICE_KEY_ID);
  existing.onsuccess = () => {
    const winner = existing.result instanceof CryptoKey ? existing.result : null;
    if (!winner) store.put(generated, DEVICE_KEY_ID);
    transaction.oncomplete = () => resolve(winner ?? generated);
  };
  transaction.onerror = () => reject(transaction.error ?? new CryptoError("malformed", "device key write failed"));
  transaction.onabort = () => reject(transaction.error ?? new CryptoError("malformed", "device key write aborted"));
  return promise;
}

export async function wipeKeystore(ownerId: string): Promise<void> {
  await runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const handles = handlesFor(ownerId);
    handles.deviceKey = null;
    if (handles.database) {
      handles.database.close();
      handles.database = null;
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const request = requireIndexedDb().deleteDatabase(databaseName(ownerId));
    request.onblocked = () => {
      handles.wipeBlocked = true;
      reject(new CryptoError("locked", "the account keystore is still open in another tab; close it and try again"));
    };
    request.onsuccess = () => {
      handles.wipeBlocked = false;
      resolve();
    };
    request.onerror = () => {
      handles.wipeBlocked = false;
      reject(request.error ?? new CryptoError("malformed", "failed to delete the keystore database"));
    };
    await promise;
  });
}

export async function closeKeystore(ownerId: string): Promise<void> {
  await runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const handles = handlesFor(ownerId);
    handles.deviceKey = null;
    if (handles.database) {
      handles.database.close();
      handles.database = null;
    }
  });
}
