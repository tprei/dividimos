import { getSupabaseStorageNamespace } from "@/lib/supabase/client";
import { aeadOpen, aeadSeal, importAeadKey } from "./aead";
import { asBufferSource, encodeFields, equalBytes, fromBase64Url } from "./bytes";
import { E2eeError } from "./errors";
import { importDecryptionKey } from "./hpke";
import { importSigningKey } from "./identity";
import {
  type AccountBundle,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  parseAccountBundle,
} from "./labels";

export type UnlockedAccount = {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
  signingKey: CryptoKey;
  decryptionKey: CryptoKey;
  selfDataKey: CryptoKey;
  receiptDigestKey: Uint8Array;
};

const DB_VERSION = 3;
const DEVICE_STORE = "device";
const ACCOUNT_STORE = "account";
const EPOCHS_STORE = "epochs";
const PINS_STORE = "pins";
const VERIFICATION_STORE = "verification";
const HANDOVER_STORE = "handover";
const DEVICE_KEY_ID = "device";

type StoredAccount = { userId: string; generation: number; sealedBundle: Uint8Array };
type StoredHandover = { userId: string; deviceId: string; expectedGeneration: number; sealedBundle: Uint8Array };

export type PendingDeviceHandover = {
  userId: string;
  deviceId: string;
  expectedGeneration: number;
  successorBundle: Uint8Array;
};
type StoredEpoch = Uint8Array;
type StoredPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };
type StoredVerificationPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };

let operationChain: Promise<unknown> = Promise.resolve();
let deviceKeyPromise: Promise<CryptoKey> | null = null;
let cachedDatabase: IDBDatabase | null = null;

// Every exported operation runs under this chain, including wipeKeystore, so
// operations never interleave: an in-flight write always lands before the
// database is deleted and can never resurrect keys after a wipe.
function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = operationChain.then(operation, operation);
  operationChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function requireIndexedDb(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) {
    throw new E2eeError("unsupported", "IndexedDB is not available");
  }
  return factory;
}

function databaseName(): string {
  return `dividimos-keys:${getSupabaseStorageNamespace()}`;
}

function accountAad(userId: string): Uint8Array {
  return encodeFields("keystore-account", [userId]);
}

function epochAad(groupId: string, epoch: number): Uint8Array {
  return encodeFields("keystore-epoch", [groupId, epoch]);
}

function epochRecordId(groupId: string, epoch: number): string {
  return `${groupId}:${epoch}`;
}

function requirePositiveInteger(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new E2eeError("malformed", `${name} must be a positive integer`);
  }
}

function connect(): Promise<IDBDatabase> {
  if (cachedDatabase) return Promise.resolve(cachedDatabase);
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = requireIndexedDb().open(databaseName(), DB_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(DEVICE_STORE)) {
      database.createObjectStore(DEVICE_STORE);
    }
    if (!database.objectStoreNames.contains(ACCOUNT_STORE)) {
      database.createObjectStore(ACCOUNT_STORE, { keyPath: "userId" });
    }
    if (!database.objectStoreNames.contains(EPOCHS_STORE)) {
      database.createObjectStore(EPOCHS_STORE);
    }
    if (!database.objectStoreNames.contains(PINS_STORE)) {
      database.createObjectStore(PINS_STORE, { keyPath: "userId" });
    }
    if (!database.objectStoreNames.contains(VERIFICATION_STORE)) {
      database.createObjectStore(VERIFICATION_STORE);
    }
    if (!database.objectStoreNames.contains(HANDOVER_STORE)) {
      database.createObjectStore(HANDOVER_STORE, { keyPath: "userId" });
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
  request.onerror = () =>
    reject(request.error ?? new E2eeError("malformed", "failed to open the keystore database"));
  return promise;
}

function readValue(database: IDBDatabase, storeName: string, key: string): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const request = database.transaction(storeName, "readonly").objectStore(storeName).get(key);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new E2eeError("malformed", "keystore read failed"));
  return promise;
}

function readAllKeys(database: IDBDatabase, storeName: string): Promise<IDBValidKey[]> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBValidKey[]>();
  const request = database.transaction(storeName, "readonly").objectStore(storeName).getAllKeys();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new E2eeError("malformed", "keystore read failed"));
  return promise;
}

function awaitTransaction(transaction: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  transaction.oncomplete = () => resolve();
  transaction.onerror = () =>
    reject(transaction.error ?? new E2eeError("malformed", "keystore transaction failed"));
  transaction.onabort = () =>
    reject(transaction.error ?? new E2eeError("malformed", "keystore transaction aborted"));
  return promise;
}

function writeValue(
  database: IDBDatabase,
  storeName: string,
  key: string,
  value: unknown,
): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(value, key);
  return awaitTransaction(transaction);
}

function writeRow(database: IDBDatabase, storeName: string, row: StoredAccount | StoredHandover): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(row);
  return awaitTransaction(transaction);
}

function deviceKey(): Promise<CryptoKey> {
  if (!deviceKeyPromise) {
    deviceKeyPromise = loadOrCreateDeviceKey().catch((error: unknown) => {
      deviceKeyPromise = null;
      throw error;
    });
  }
  return deviceKeyPromise;
}

async function loadOrCreateDeviceKey(): Promise<CryptoKey> {
  const database = await connect();
  const stored = await readValue(database, DEVICE_STORE, DEVICE_KEY_ID);
  if (stored !== undefined) {
    if (!(stored instanceof CryptoKey)) {
      throw new E2eeError("malformed", "device record is not a CryptoKey");
    }
    return stored;
  }
  const generated = await globalThis.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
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
  transaction.onerror = () =>
    reject(transaction.error ?? new E2eeError("malformed", "device key write failed"));
  transaction.onabort = () =>
    reject(transaction.error ?? new E2eeError("malformed", "device key write aborted"));
  return promise;
}

async function publicRawFromPkcs8(
  privatePkcs8: Uint8Array,
  algorithm: "Ed25519" | "X25519",
): Promise<Uint8Array> {
  // The private key is imported extractable only for this JWK export and
  // dropped here; the keys handed out below are imported non-extractable.
  const temporary = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    asBufferSource(privatePkcs8),
    { name: algorithm },
    true,
    algorithm === "Ed25519" ? ["sign"] : ["deriveBits"],
  );
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", temporary);
  if (typeof jwk.x !== "string") {
    throw new E2eeError("malformed", `${algorithm} private key has no public coordinate`);
  }
  return fromBase64Url(jwk.x);
}

type VerifiedBundle = { bundle: Uint8Array; parsed: AccountBundle };

async function openStoredBundle(userId: string): Promise<VerifiedBundle | null> {
  const database = await connect();
  const stored = await readValue(database, ACCOUNT_STORE, userId);
  if (stored === undefined) return null;
  if (typeof stored !== "object" || stored === null) {
    throw new E2eeError("malformed", "account record is not an object");
  }
  const row = stored as Record<string, unknown>;
  if (row.userId !== userId) {
    throw new E2eeError("malformed", "account record does not match its key");
  }
  if (typeof row.generation !== "number") {
    throw new E2eeError("malformed", "account record has no generation");
  }
  if (!(row.sealedBundle instanceof Uint8Array)) {
    throw new E2eeError("malformed", "account record has no sealed bundle");
  }
  const bundle = await aeadOpen(await deviceKey(), row.sealedBundle, accountAad(userId));
  const parsed = parseAccountBundle(bundle);
  if (parsed.userId !== userId || parsed.generation !== row.generation) {
    throw new E2eeError("malformed", "account bundle does not match its stored row");
  }
  return { bundle, parsed };
}

async function unlockAccount(parsed: AccountBundle): Promise<UnlockedAccount> {
  const [identityPublicRaw, encryptionPublicRaw, selfDataKeyBytes, receiptDigestKey, signingKey, decryptionKey] =
    await Promise.all([
      publicRawFromPkcs8(parsed.identityPkcs8, "Ed25519"),
      publicRawFromPkcs8(parsed.encryptionPkcs8, "X25519"),
      deriveSelfDataKeyBytes(parsed.identityPkcs8, parsed.userId),
      deriveReceiptDigestKeyBytes(parsed.identityPkcs8, parsed.userId),
      importSigningKey(parsed.identityPkcs8),
      importDecryptionKey(parsed.encryptionPkcs8),
    ]);
  const selfDataKey = await importAeadKey(selfDataKeyBytes);
  return {
    userId: parsed.userId,
    generation: parsed.generation,
    identityPublicRaw,
    encryptionPublicRaw,
    signingKey,
    decryptionKey,
    selfDataKey,
    receiptDigestKey,
  };
}

export async function validateAccountBundle(bundle: Uint8Array): Promise<UnlockedAccount> {
  return unlockAccount(parseAccountBundle(bundle));
}

export function saveAccountBundle(input: {
  userId: string;
  generation: number;
  bundle: Uint8Array;
}): Promise<void> {
  return runExclusive(async () => {
    requirePositiveInteger(input.generation, "account generation");
    if (!(input.bundle instanceof Uint8Array)) {
      throw new E2eeError("malformed", "account bundle must be bytes");
    }
    const parsed = parseAccountBundle(input.bundle);
    if (parsed.userId !== input.userId || parsed.generation !== input.generation) {
      throw new E2eeError("malformed", "account bundle does not match the row being saved");
    }
    const sealedBundle = await aeadSeal(await deviceKey(), input.bundle, accountAad(input.userId));
    const database = await connect();
    await writeRow(database, ACCOUNT_STORE, {
      userId: input.userId,
      generation: input.generation,
      sealedBundle,
    });
  });
}

export function loadAccount(userId: string): Promise<UnlockedAccount | null> {
  return runExclusive(async () => {
    const stored = await openStoredBundle(userId);
    return stored ? unlockAccount(stored.parsed) : null;
  });
}

export function exportAccountBundle(userId: string): Promise<Uint8Array | null> {
  return runExclusive(async () => {
    const stored = await openStoredBundle(userId);
    return stored ? stored.bundle : null;
  });
}

/** The users whose account bundle this device holds. */
export function storedAccountUserIds(): Promise<string[]> {
  return runExclusive(async () => {
    const database = await connect();
    const userIds: string[] = [];
    for (const key of await readAllKeys(database, ACCOUNT_STORE)) {
      if (typeof key === "string") userIds.push(key);
    }
    return userIds;
  });
}

function handoverAad(input: Omit<StoredHandover, "sealedBundle">): Uint8Array {
  return encodeFields("keystore-device-handover", [input.userId, input.deviceId, input.expectedGeneration]);
}

export function savePendingDeviceHandover(input: PendingDeviceHandover): Promise<void> {
  return runExclusive(async () => {
    const { userId, deviceId, expectedGeneration, successorBundle } = input;
    requirePositiveInteger(expectedGeneration, "expected generation");
    const parsed = parseAccountBundle(successorBundle);
    if (parsed.userId !== userId || parsed.generation !== expectedGeneration + 1) {
      throw new E2eeError("malformed", "successor bundle does not follow the expected generation");
    }
    const record = { userId, deviceId, expectedGeneration };
    const sealedBundle = await aeadSeal(await deviceKey(), successorBundle, handoverAad(record));
    await writeRow(await connect(), HANDOVER_STORE, { ...record, sealedBundle });
  });
}

export function loadPendingDeviceHandover(userId: string): Promise<PendingDeviceHandover | null> {
  return runExclusive(async () => {
    const stored = await readValue(await connect(), HANDOVER_STORE, userId);
    if (stored === undefined) return null;
    if (typeof stored !== "object" || stored === null) {
      throw new E2eeError("malformed", "handover record is not an object");
    }
    const row = stored as Record<string, unknown>;
    if (row.userId !== userId || typeof row.deviceId !== "string" || typeof row.expectedGeneration !== "number"
        || !(row.sealedBundle instanceof Uint8Array)) {
      throw new E2eeError("malformed", "handover record does not match its key");
    }
    const record = { userId, deviceId: row.deviceId, expectedGeneration: row.expectedGeneration };
    const successorBundle = await aeadOpen(await deviceKey(), row.sealedBundle, handoverAad(record));
    return { ...record, successorBundle };
  });
}

export function clearPendingDeviceHandover(userId: string): Promise<void> {
  return runExclusive(async () => {
    const transaction = (await connect()).transaction(HANDOVER_STORE, "readwrite");
    transaction.objectStore(HANDOVER_STORE).delete(userId);
    await awaitTransaction(transaction);
  });
}

async function openSealedEpoch(groupId: string, epoch: number): Promise<Uint8Array | null> {
  const database = await connect();
  const stored: unknown = await readValue(database, EPOCHS_STORE, epochRecordId(groupId, epoch));
  if (stored === undefined) return null;
  if (!(stored instanceof Uint8Array)) {
    throw new E2eeError("malformed", "epoch record is not sealed bytes");
  }
  return aeadOpen(await deviceKey(), stored as StoredEpoch, epochAad(groupId, epoch));
}

export function saveEpochKey(input: {
  groupId: string;
  epoch: number;
  raw: Uint8Array;
}): Promise<void> {
  return runExclusive(async () => {
    requirePositiveInteger(input.epoch, "epoch");
    if (!(input.raw instanceof Uint8Array)) {
      throw new E2eeError("malformed", "epoch key must be bytes");
    }
    const sealed = await aeadSeal(await deviceKey(), input.raw, epochAad(input.groupId, input.epoch));
    const database = await connect();
    await writeValue(database, EPOCHS_STORE, epochRecordId(input.groupId, input.epoch), sealed);
  });
}

export function loadEpochKey(input: {
  groupId: string;
  epoch: number;
}): Promise<CryptoKey | null> {
  return runExclusive(async () => {
    const raw = await openSealedEpoch(input.groupId, input.epoch);
    return raw ? importAeadKey(raw) : null;
  });
}

export function loadEpochKeyBytes(input: {
  groupId: string;
  epoch: number;
}): Promise<Uint8Array | null> {
  return runExclusive(() => openSealedEpoch(input.groupId, input.epoch));
}

export async function listEpochs(groupId: string): Promise<number[]> {
  return runExclusive(async () => {
    const database = await connect();
    const prefix = `${groupId}:`;
    const epochs: number[] = [];
    for (const key of await readAllKeys(database, EPOCHS_STORE)) {
      if (typeof key !== "string" || !key.startsWith(prefix)) continue;
      const epoch = Number(key.slice(prefix.length));
      if (!Number.isInteger(epoch) || epoch < 1) {
        throw new E2eeError("malformed", `epoch record key is malformed: ${key}`);
      }
      epochs.push(epoch);
    }
    return epochs.sort((a, b) => a - b);
  });
}

export type PinRecord = Omit<StoredPin, "userId">;

function parsePin(userId: string, stored: unknown): PinRecord | null {
  if (stored === undefined) return null;
  if (typeof stored !== "object" || stored === null) {
    throw new E2eeError("malformed", "pin record is not an object");
  }
  const row = stored as Record<string, unknown>;
  if (row.userId !== userId || typeof row.generation !== "number") {
    throw new E2eeError("malformed", "pin record does not match its key");
  }
  if (!(row.identityPublicRaw instanceof Uint8Array)) {
    throw new E2eeError("malformed", "pin record has no identity key");
  }
  return { generation: row.generation, identityPublicRaw: row.identityPublicRaw };
}

export function getPin(userId: string): Promise<PinRecord | null> {
  return runExclusive(async () => {
    const database = await connect();
    return parsePin(userId, await readValue(database, PINS_STORE, userId));
  });
}

export type PinAdvance = "advanced" | "unchanged" | "refused";

export function advancePin(input: StoredPin): Promise<PinAdvance> {
  return runExclusive(async () => {
    const { userId, generation, identityPublicRaw } = input;
    requirePositiveInteger(generation, "pin generation");
    if (!(identityPublicRaw instanceof Uint8Array) || identityPublicRaw.length !== 32) {
      throw new E2eeError("malformed", "pin identity key must be 32 bytes");
    }
    const database = await connect();
    const transaction = database.transaction([PINS_STORE, VERIFICATION_STORE], "readwrite");
    const pins = transaction.objectStore(PINS_STORE);
    const request = pins.get(userId);
    const decision = Promise.withResolvers<PinAdvance>();
    request.onsuccess = () => {
      let pin: PinRecord | null;
      try {
        pin = parsePin(userId, request.result);
      } catch (error) {
        decision.reject(error);
        return;
      }
      if (pin && generation <= pin.generation) {
        const matches = generation === pin.generation && equalBytes(pin.identityPublicRaw, identityPublicRaw);
        decision.resolve(matches ? "unchanged" : "refused");
        return;
      }
      const row = { userId, generation, identityPublicRaw };
      pins.put(row);
      transaction.objectStore(VERIFICATION_STORE).put(row, verificationPinId(userId, generation));
      decision.resolve("advanced");
    };
    const [result] = await Promise.all([decision.promise, awaitTransaction(transaction)]);
    return result;
  });
}

function verificationPinId(userId: string, generation: number): string {
  return `${userId}:${generation}`;
}

export function getVerificationPin(userId: string, generation: number): Promise<StoredVerificationPin | null> {
  return runExclusive(async () => {
    const database = await connect();
    const stored = await readValue(database, VERIFICATION_STORE, verificationPinId(userId, generation));
    if (stored === undefined) return null;
    if (typeof stored !== "object" || stored === null) {
      throw new E2eeError("malformed", "verification pin record is not an object");
    }
    const row = stored as Record<string, unknown>;
    if (row.userId !== userId || row.generation !== generation) {
      throw new E2eeError("malformed", "verification pin record does not match its key");
    }
    if (!(row.identityPublicRaw instanceof Uint8Array)) {
      throw new E2eeError("malformed", "verification pin record has no identity key");
    }
    return { userId, generation, identityPublicRaw: row.identityPublicRaw };
  });
}

export function setVerificationPin(input: {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
}): Promise<void> {
  return runExclusive(async () => {
    requirePositiveInteger(input.generation, "verification pin generation");
    if (!(input.identityPublicRaw instanceof Uint8Array) || input.identityPublicRaw.length !== 32) {
      throw new E2eeError("malformed", "verification pin identity key must be 32 bytes");
    }
    const database = await connect();
    const row: StoredVerificationPin = {
      userId: input.userId,
      generation: input.generation,
      identityPublicRaw: input.identityPublicRaw,
    };
    await writeValue(database, VERIFICATION_STORE, verificationPinId(input.userId, input.generation), row);
  });
}

export async function wipeKeystore(): Promise<void> {
  await runExclusive(async () => {
    deviceKeyPromise = null;
    if (cachedDatabase) {
      cachedDatabase.close();
      cachedDatabase = null;
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const request = requireIndexedDb().deleteDatabase(databaseName());
    request.onblocked = () => resolve();
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new E2eeError("malformed", "failed to delete the keystore database"));
    await promise;
  });
}
