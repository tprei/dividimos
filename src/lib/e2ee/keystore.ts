import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { aeadOpen, aeadSeal, importAeadKey } from "./aead";
import { asBufferSource, concatBytes, encodeFields, equalBytes, fromBase64Url } from "./bytes";
import { E2eeError } from "./errors";
import { importDecryptionKey } from "./hpke";
import { importSigningKey } from "./identity";
import {
  type AccountBundle,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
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
  vendorDataKey: CryptoKey;
  receiptDigestKey: Uint8Array;
};

const DB_VERSION = 1;
const DEVICE_STORE = "device";
const ACCOUNT_STORE = "account";
const EPOCHS_STORE = "epochs";
const PINS_STORE = "pins";
const VERIFICATION_STORE = "verification";
const HANDOVER_STORE = "handover";
const APPROVAL_STORE = "approval";
const DEVICE_KEY_ID = "device";

type StoredAccount = { userId: string; generation: number; sealedBundle: Uint8Array; superseded: boolean };
type StoredHandover = { userId: string; deviceId: string; expectedGeneration: number; sealedBundle: Uint8Array };
type StoredApproval = {
  userId: string;
  requestId: string;
  expiresAt: string;
  ephemeralPublicRaw: Uint8Array;
  sealed: Uint8Array;
};

export type PendingDeviceHandover = {
  userId: string;
  deviceId: string;
  expectedGeneration: number;
  successorBundle: Uint8Array;
};

export type PendingDeviceApproval = {
  userId: string;
  requestId: string;
  expiresAt: string;
  ephemeralPublicRaw: Uint8Array;
  requesterNonce: Uint8Array;
  requesterPkcs8: Uint8Array;
};
type StoredEpoch = Uint8Array;
type StoredPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };
type StoredVerificationPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };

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
function runExclusive<T>(ownerId: string, operation: () => Promise<T>): Promise<T> {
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
    throw new E2eeError("unsupported", "IndexedDB is not available");
  }
  return factory;
}

function databaseName(ownerId: string): string {
  return `dividimos-keys:${getSupabaseStorageNamespace()}:${encodeURIComponent(ownerId)}`;
}

function requireOwnerId(ownerId: string): void {
  if (typeof ownerId !== "string" || ownerId === "") {
    throw new E2eeError("malformed", "owner id must be a non-empty string");
  }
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

function connect(ownerId: string): Promise<IDBDatabase> {
  const handles = handlesFor(ownerId);
  if (handles.wipeBlocked) {
    return Promise.reject(
      new E2eeError("locked", "the account keystore is still being removed; close the other tab and try again"),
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

function writeRow(
  database: IDBDatabase,
  storeName: string,
  row: StoredAccount | StoredHandover | StoredApproval,
): Promise<void> {
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(row);
  return awaitTransaction(transaction);
}

function deviceKey(ownerId: string): Promise<CryptoKey> {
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

async function readStoredAccount(database: IDBDatabase, userId: string): Promise<StoredAccount | null> {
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
  return { userId, generation: row.generation, sealedBundle: row.sealedBundle, superseded: row.superseded === true };
}

async function openStoredBundle(userId: string): Promise<VerifiedBundle | null> {
  const database = await connect(userId);
  const row = await readStoredAccount(database, userId);
  if (row === null || row.superseded) return null;
  const bundle = await aeadOpen(await deviceKey(userId), row.sealedBundle, accountAad(userId));
  const parsed = parseAccountBundle(bundle);
  if (parsed.userId !== userId || parsed.generation !== row.generation) {
    throw new E2eeError("malformed", "account bundle does not match its stored row");
  }
  return { bundle, parsed };
}

async function unlockAccount(parsed: AccountBundle): Promise<UnlockedAccount> {
  const [
    identityPublicRaw,
    encryptionPublicRaw,
    selfDataKeyBytes,
    receiptDigestKey,
    vendorDataKeyBytes,
    signingKey,
    decryptionKey,
  ] = await Promise.all([
    publicRawFromPkcs8(parsed.identityPkcs8, "Ed25519"),
    publicRawFromPkcs8(parsed.encryptionPkcs8, "X25519"),
    deriveSelfDataKeyBytes(parsed.identityPkcs8, parsed.userId),
    deriveReceiptDigestKeyBytes(parsed.identityPkcs8, parsed.userId),
    deriveVendorDataKeyBytes(parsed.vendorDataSeed),
    importSigningKey(parsed.identityPkcs8),
    importDecryptionKey(parsed.encryptionPkcs8),
  ]);
  const selfDataKey = await importAeadKey(selfDataKeyBytes);
  const vendorDataKey = await importAeadKey(vendorDataKeyBytes);
  return {
    userId: parsed.userId,
    generation: parsed.generation,
    identityPublicRaw,
    encryptionPublicRaw,
    signingKey,
    decryptionKey,
    selfDataKey,
    vendorDataKey,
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
  return runExclusive(input.userId, async () => {
    requireOwnerId(input.userId);
    requirePositiveInteger(input.generation, "account generation");
    if (!(input.bundle instanceof Uint8Array)) {
      throw new E2eeError("malformed", "account bundle must be bytes");
    }
    const parsed = parseAccountBundle(input.bundle);
    if (parsed.userId !== input.userId || parsed.generation !== input.generation) {
      throw new E2eeError("malformed", "account bundle does not match the row being saved");
    }
    const database = await connect(input.userId);
    const sealedBundle = await aeadSeal(
      await deviceKey(input.userId),
      input.bundle,
      accountAad(input.userId),
    );
    await writeRow(database, ACCOUNT_STORE, {
      userId: input.userId,
      generation: input.generation,
      sealedBundle,
      superseded: false,
    });
  });
}

export function loadAccount(userId: string): Promise<UnlockedAccount | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const stored = await openStoredBundle(userId);
    return stored ? unlockAccount(stored.parsed) : null;
  });
}

export function exportAccountBundle(userId: string): Promise<Uint8Array | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const stored = await openStoredBundle(userId);
    return stored ? stored.bundle : null;
  });
}

/** Marks the stored copy of `generation` superseded; a different generation stays as stored. */
export function markAccountSuperseded(input: { userId: string; generation: number }): Promise<void> {
  return runExclusive(input.userId, async () => {
    requireOwnerId(input.userId);
    requirePositiveInteger(input.generation, "account generation");
    const database = await connect(input.userId);
    const row = await readStoredAccount(database, input.userId);
    if (row === null || row.superseded || row.generation !== input.generation) return;
    await writeRow(database, ACCOUNT_STORE, { ...row, superseded: true });
  });
}

function handoverAad(input: Omit<StoredHandover, "sealedBundle">): Uint8Array {
  return encodeFields("keystore-device-handover", [input.userId, input.deviceId, input.expectedGeneration]);
}

export function savePendingDeviceHandover(input: PendingDeviceHandover): Promise<void> {
  return runExclusive(input.userId, async () => {
    const { userId, deviceId, expectedGeneration, successorBundle } = input;
    requireOwnerId(userId);
    requirePositiveInteger(expectedGeneration, "expected generation");
    const parsed = parseAccountBundle(successorBundle);
    if (parsed.userId !== userId || parsed.generation !== expectedGeneration + 1) {
      throw new E2eeError("malformed", "successor bundle does not follow the expected generation");
    }
    const record = { userId, deviceId, expectedGeneration };
    const database = await connect(userId);
    const sealedBundle = await aeadSeal(
      await deviceKey(userId),
      successorBundle,
      handoverAad(record),
    );
    await writeRow(database, HANDOVER_STORE, { ...record, sealedBundle });
  });
}

export function loadPendingDeviceHandover(userId: string): Promise<PendingDeviceHandover | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, HANDOVER_STORE, userId);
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
    const successorBundle = await aeadOpen(await deviceKey(userId), row.sealedBundle, handoverAad(record));
    return { ...record, successorBundle };
  });
}

export function clearPendingDeviceHandover(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const transaction = database.transaction(HANDOVER_STORE, "readwrite");
    transaction.objectStore(HANDOVER_STORE).delete(userId);
    await awaitTransaction(transaction);
  });
}

function approvalAad(input: Pick<StoredApproval, "userId" | "requestId" | "expiresAt">): Uint8Array {
  return encodeFields("keystore-device-approval", [input.userId, input.requestId, input.expiresAt]);
}

function deletePendingApproval(database: IDBDatabase, userId: string): Promise<void> {
  const transaction = database.transaction(APPROVAL_STORE, "readwrite");
  transaction.objectStore(APPROVAL_STORE).delete(userId);
  return awaitTransaction(transaction);
}

export function savePendingDeviceApproval(input: PendingDeviceApproval): Promise<void> {
  return runExclusive(input.userId, async () => {
    const { userId, requestId, expiresAt, ephemeralPublicRaw, requesterNonce, requesterPkcs8 } = input;
    requireOwnerId(userId);
    if (
      requestId === "" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      ephemeralPublicRaw.length !== 32 ||
      requesterNonce.length !== 32 ||
      requesterPkcs8.length === 0
    ) {
      throw new E2eeError("malformed", "device approval request is incomplete");
    }
    const record = { userId, requestId, expiresAt };
    const database = await connect(userId);
    const sealed = await aeadSeal(
      await deviceKey(userId),
      concatBytes(requesterNonce, requesterPkcs8),
      approvalAad(record),
    );
    await writeRow(database, APPROVAL_STORE, { ...record, ephemeralPublicRaw, sealed });
  });
}

export function loadPendingDeviceApproval(userId: string): Promise<PendingDeviceApproval | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, APPROVAL_STORE, userId);
    if (stored === undefined) return null;
    if (typeof stored !== "object" || stored === null) {
      throw new E2eeError("malformed", "device approval record is not an object");
    }
    const row = stored as Record<string, unknown>;
    if (
      row.userId !== userId ||
      typeof row.requestId !== "string" ||
      typeof row.expiresAt !== "string" ||
      !(row.ephemeralPublicRaw instanceof Uint8Array) ||
      row.ephemeralPublicRaw.length !== 32 ||
      !(row.sealed instanceof Uint8Array)
    ) {
      throw new E2eeError("malformed", "device approval record does not match its key");
    }
    const record = { userId, requestId: row.requestId, expiresAt: row.expiresAt };
    const plain = await aeadOpen(await deviceKey(userId), row.sealed, approvalAad(record));
    if (plain.length <= 32) throw new E2eeError("malformed", "device approval record is truncated");
    return {
      ...record,
      ephemeralPublicRaw: row.ephemeralPublicRaw,
      requesterNonce: plain.slice(0, 32),
      requesterPkcs8: plain.slice(32),
    };
  });
}

export function clearPendingDeviceApproval(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    await deletePendingApproval(await connect(userId), userId);
  });
}

export function clearExpiredPendingDeviceApproval(userId: string, now: number): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, APPROVAL_STORE, userId);
    if (stored === undefined) return;
    const expiresAt =
      typeof stored === "object" && stored !== null && "expiresAt" in stored ? stored.expiresAt : undefined;
    if (typeof expiresAt === "string" && Date.parse(expiresAt) > now) return;
    await deletePendingApproval(database, userId);
  });
}

async function openSealedEpoch(ownerId: string, groupId: string, epoch: number): Promise<Uint8Array | null> {
  const database = await connect(ownerId);
  const stored: unknown = await readValue(database, EPOCHS_STORE, epochRecordId(groupId, epoch));
  if (stored === undefined) return null;
  if (!(stored instanceof Uint8Array)) {
    throw new E2eeError("malformed", "epoch record is not sealed bytes");
  }
  return aeadOpen(await deviceKey(ownerId), stored as StoredEpoch, epochAad(groupId, epoch));
}

export function saveEpochKey(input: {
  ownerId: string;
  groupId: string;
  epoch: number;
  raw: Uint8Array;
}): Promise<void> {
  return runExclusive(input.ownerId, async () => {
    requireOwnerId(input.ownerId);
    requirePositiveInteger(input.epoch, "epoch");
    if (!(input.raw instanceof Uint8Array)) {
      throw new E2eeError("malformed", "epoch key must be bytes");
    }
    const existing = await openSealedEpoch(input.ownerId, input.groupId, input.epoch);
    if (existing !== null && !equalBytes(existing, input.raw)) {
      throw new E2eeError("locked", "a different epoch key already exists for this group and epoch");
    }
    if (existing !== null) return;
    const database = await connect(input.ownerId);
    const sealed = await aeadSeal(
      await deviceKey(input.ownerId),
      input.raw,
      epochAad(input.groupId, input.epoch),
    );
    await writeValue(database, EPOCHS_STORE, epochRecordId(input.groupId, input.epoch), sealed);
  });
}

export function loadEpochKeyBytes(input: {
  ownerId: string;
  groupId: string;
  epoch: number;
}): Promise<Uint8Array | null> {
  return runExclusive(input.ownerId, async () => {
    requireOwnerId(input.ownerId);
    return openSealedEpoch(input.ownerId, input.groupId, input.epoch);
  });
}

export async function listEpochs(ownerId: string, groupId: string): Promise<number[]> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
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

export function getPin(ownerId: string, userId: string): Promise<PinRecord | null> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
    return parsePin(userId, await readValue(database, PINS_STORE, userId));
  });
}

export type PinAdvance = "advanced" | "unchanged" | "refused";

export function advancePin(ownerId: string, input: StoredPin): Promise<PinAdvance> {
  return runExclusive(ownerId, async () => {
    const { userId, generation, identityPublicRaw } = input;
    requireOwnerId(ownerId);
    requirePositiveInteger(generation, "pin generation");
    if (!(identityPublicRaw instanceof Uint8Array) || identityPublicRaw.length !== 32) {
      throw new E2eeError("malformed", "pin identity key must be 32 bytes");
    }
    const database = await connect(ownerId);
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

export function getVerificationPin(
  ownerId: string,
  userId: string,
  generation: number,
): Promise<StoredVerificationPin | null> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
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

export function setVerificationPin(
  ownerId: string,
  input: {
    userId: string;
    generation: number;
    identityPublicRaw: Uint8Array;
  },
): Promise<void> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    requirePositiveInteger(input.generation, "verification pin generation");
    if (!(input.identityPublicRaw instanceof Uint8Array) || input.identityPublicRaw.length !== 32) {
      throw new E2eeError("malformed", "verification pin identity key must be 32 bytes");
    }
    const database = await connect(ownerId);
    const row: StoredVerificationPin = {
      userId: input.userId,
      generation: input.generation,
      identityPublicRaw: input.identityPublicRaw,
    };
    await writeValue(database, VERIFICATION_STORE, verificationPinId(input.userId, input.generation), row);
  });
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
      reject(
        new E2eeError(
          "locked",
          "the account keystore is still open in another tab; close it and try again",
        ),
      );
    };
    request.onsuccess = () => {
      handles.wipeBlocked = false;
      resolve();
    };
    request.onerror = () => {
      handles.wipeBlocked = false;
      reject(request.error ?? new E2eeError("malformed", "failed to delete the keystore database"));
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
