import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { aeadOpen, aeadSeal, importAeadKey } from "./encryption";
import { equalBytes, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal } from "./key-wrapping";
import {
  type KeyPairBytes,
  generateIdentityKeyPair,
  sign,
  verifySignature,
} from "./signing";
import {
  accountBundleBytes,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
} from "./labels";
import {
  exportAccountBundle,
  loadAccount,
  markAccountSuperseded,
  saveAccountBundle,
  validateAccountBundle,
  type UnlockedAccount,
} from "./key-storage";
import {
  clearExpiredPendingDeviceApproval,
  clearPendingDeviceApproval,
  loadPendingDeviceApproval,
  savePendingDeviceApproval,
} from "./device-approval-storage";
import {
  clearPendingDeviceHandover,
  loadPendingDeviceHandover,
  savePendingDeviceHandover,
} from "./device-handover-storage";
import { advancePin, getPin, getVerificationPin, setVerificationPin } from "./key-pin-storage";
import { listEpochs, loadEpochKeyBytes, saveEpochKey } from "./epoch-key-storage";
import { closeKeystore, wipeKeystore } from "./key-database";

const databaseNameFor = (userId: string) =>
  `dividimos-keys:${getSupabaseStorageNamespace()}:${encodeURIComponent(userId)}`;
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PEER = "44444444-4444-4444-8444-444444444444";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const USER_C = "55555555-5555-4555-8555-555555555555";
const REQUEST_ID = "66666666-6666-4666-8666-666666666666";
const pendingApproval = (userId: string) => ({
  userId,
  requestId: REQUEST_ID,
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  ephemeralPublicRaw: new Uint8Array(32).fill(7),
  requesterNonce: new Uint8Array(32).fill(8),
  requesterPkcs8: utf8("requester-pkcs8"),
});

type GeneratedKeys = {
  identity: KeyPairBytes;
  encryption: KeyPairBytes;
  bundle: Uint8Array;
};

async function makeBundle(userId: string, generation: number): Promise<GeneratedKeys> {
  const [identity, encryption] = await Promise.all([
    generateIdentityKeyPair(),
    generateEncryptionKeyPair(),
  ]);
  return {
    identity,
    encryption,
    bundle: accountBundleBytes(userId, generation, identity.privatePkcs8, encryption.privatePkcs8, new Uint8Array(32).fill(7)),
  };
}

function readStoredDeviceKey(userId: string): Promise<CryptoKey | undefined> {
  const { promise, resolve, reject } = Promise.withResolvers<CryptoKey | undefined>();
  const request = indexedDB.open(databaseNameFor(userId));
  request.onsuccess = () => {
    const database = request.result;
    const read = database.transaction("device", "readonly").objectStore("device").get("device");
    read.onsuccess = () => {
      database.close();
      resolve(read.result);
    };
    read.onerror = () => reject(read.error);
  };
  request.onerror = () => reject(request.error);
  return promise;
}

function putRawRow(userId: string, storeName: string, row: unknown, key?: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const open = indexedDB.open(databaseNameFor(userId));
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const transaction = open.result.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(row, key);
    transaction.oncomplete = () => {
      open.result.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
  };
  return promise;
}

describe("keystore", () => {
  beforeEach(async () => {
    await Promise.all([wipeKeystore(USER_A), wipeKeystore(USER_B)]);
  });

  it("loads an account that signs and opens HPKE seals", async () => {
    const { identity, encryption, bundle } = await makeBundle(USER_A, 3);
    await saveAccountBundle({ userId: USER_A, generation: 3, bundle });

    const account: UnlockedAccount = (await loadAccount(USER_A))!;
    expect(account.userId).toBe(USER_A);
    expect(account.generation).toBe(3);
    expect(equalBytes(account.identityPublicRaw, identity.publicRaw)).toBe(true);
    expect(equalBytes(account.encryptionPublicRaw, encryption.publicRaw)).toBe(true);

    const message = utf8("recibo v1");
    const signature = await sign(account.signingKey, message);
    await expect(verifySignature(identity.publicRaw, message, signature)).resolves.toBe(true);

    const sealed = await hpkeSeal({
      recipientPublicRaw: encryption.publicRaw,
      info: utf8("dividimos/keyring-wrap/v1"),
      aad: utf8("aad"),
      plaintext: utf8("chave da epoca"),
    });
    const opened = await hpkeOpen({
      recipientKey: account.decryptionKey,
      recipientPublicRaw: encryption.publicRaw,
      info: utf8("dividimos/keyring-wrap/v1"),
      aad: utf8("aad"),
      sealed,
    });
    expect(fromUtf8(opened)).toBe("chave da epoca");

    const expectedSelfDataKey = await importAeadKey(
      await deriveSelfDataKeyBytes(identity.privatePkcs8, USER_A),
    );
    const sealedData = await aeadSeal(account.selfDataKey, utf8("meus dados"), utf8("self"));
    const openedData = await aeadOpen(expectedSelfDataKey, sealedData, utf8("self"));
    expect(fromUtf8(openedData)).toBe("meus dados");

    const expectedReceiptDigestKey = await deriveReceiptDigestKeyBytes(
      identity.privatePkcs8,
      USER_A,
    );
    expect(equalBytes(account.receiptDigestKey, expectedReceiptDigestKey)).toBe(true);
  });

  it("stores non-extractable keys", async () => {
    const { bundle } = await makeBundle(USER_A, 1);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle });

    const account = (await loadAccount(USER_A))!;
    expect(account.signingKey.extractable).toBe(false);
    expect(account.decryptionKey.extractable).toBe(false);
    expect(account.selfDataKey.extractable).toBe(false);

    const deviceKey = await readStoredDeviceKey(USER_A);
    expect(deviceKey).toBeInstanceOf(CryptoKey);
    expect(deviceKey?.extractable).toBe(false);
    expect((deviceKey?.algorithm as AesKeyAlgorithm).length).toBe(256);
  });

  it("withholds a generation marked superseded until a save replaces it", async () => {
    const { bundle } = await makeBundle(USER_A, 1);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle });

    await markAccountSuperseded({ userId: USER_A, generation: 2 });
    expect((await loadAccount(USER_A))?.generation).toBe(1);

    await markAccountSuperseded({ userId: USER_A, generation: 1 });
    expect(await loadAccount(USER_A)).toBeNull();
    expect(await exportAccountBundle(USER_A)).toBeNull();

    const successor = await makeBundle(USER_A, 2);
    await saveAccountBundle({ userId: USER_A, generation: 2, bundle: successor.bundle });
    expect((await loadAccount(USER_A))?.generation).toBe(2);
  });

  it("derives a non-extractable vendor data key from the bundle seed", async () => {
    const identity = await generateIdentityKeyPair();
    const encryption = await generateEncryptionKeyPair();
    const seed = new Uint8Array(32).fill(5);
    const account = await validateAccountBundle(accountBundleBytes(USER_A, 1, identity.privatePkcs8, encryption.privatePkcs8, seed));
    expect(account.vendorDataKey.extractable).toBe(false);
    const sealed = await aeadSeal(account.vendorDataKey, utf8("dados do fornecedor"), utf8("vendor"));
    const sameSeed = await importAeadKey(await deriveVendorDataKeyBytes(seed));
    expect(fromUtf8(await aeadOpen(sameSeed, sealed, utf8("vendor")))).toBe("dados do fornecedor");
    const otherSeed = await importAeadKey(await deriveVendorDataKeyBytes(new Uint8Array(32).fill(6)));
    await expect(aeadOpen(otherSeed, sealed, utf8("vendor"))).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("roundtrips epoch keys", async () => {
    const raw = new Uint8Array(32).fill(7);
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2, raw });

    const stored = await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2 });
    if (!stored) throw new Error("epoch key was not stored");
    expect(equalBytes(stored, raw)).toBe(true);
    const key = await importAeadKey(stored);
    const sealed = await aeadSeal(key, utf8("lançamento"), utf8("ledger"));
    const opened = await aeadOpen(key, sealed, utf8("ledger"));
    expect(fromUtf8(opened)).toBe("lançamento");

    expect(await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 9 })).toBeNull();
    expect(await loadEpochKeyBytes({ ownerId: USER_A, groupId: "outro", epoch: 2 })).toBeNull();

    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw });
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 7, raw });
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([1, 2, 7]);
    expect(await listEpochs(USER_A, "outro")).toEqual([]);
  });

  it("never replaces a stored epoch key with different bytes", async () => {
    const original = new Uint8Array(32).fill(1);
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2, raw: original });

    await expect(saveEpochKey({
      ownerId: USER_A,
      groupId: GROUP_ID,
      epoch: 2,
      raw: new Uint8Array(32).fill(2),
    })).rejects.toMatchObject({ code: "locked" });
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2 }))!,
      original,
    )).toBe(true);

    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2, raw: original });
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2 }))!,
      original,
    )).toBe(true);

    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 3, raw: new Uint8Array(32).fill(2) });
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([2, 3]);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 3 }))!,
      new Uint8Array(32).fill(2),
    )).toBe(true);
  });

  it("scopes the no-replace refusal to one owner's group epoch", async () => {
    const rawA = new Uint8Array(32).fill(1);
    const rawB = new Uint8Array(32).fill(2);
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 4, raw: rawA });
    await saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 4, raw: rawB });

    await expect(saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 4, raw: rawA }))
      .rejects.toMatchObject({ code: "locked" });
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_B, groupId: GROUP_ID, epoch: 4 }))!,
      rawB,
    )).toBe(true);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 4 }))!,
      rawA,
    )).toBe(true);
    await saveEpochKey({ ownerId: USER_A, groupId: "outro", epoch: 4, raw: rawB });
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 4 }))!,
      rawA,
    )).toBe(true);
  });

  it("uses one device key across concurrent first saves for one account", async () => {
    const [a, b] = await Promise.all([makeBundle(USER_A, 1), makeBundle(USER_B, 1)]);
    await Promise.all([
      saveAccountBundle({ userId: USER_A, generation: 1, bundle: a.bundle }),
      saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(1) }),
      saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2, raw: new Uint8Array(32).fill(2) }),
    ]);

    const accountA = await loadAccount(USER_A);
    expect(accountA?.userId).toBe(USER_A);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1 }))!,
      new Uint8Array(32).fill(1),
    )).toBe(true);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 2 }))!,
      new Uint8Array(32).fill(2),
    )).toBe(true);

    expect(await readStoredDeviceKey(USER_A)).toBeInstanceOf(CryptoKey);

    await saveAccountBundle({ userId: USER_B, generation: 1, bundle: b.bundle });
    expect(await readStoredDeviceKey(USER_B)).toBeInstanceOf(CryptoKey);
  });

  it("keeps accounts isolated", async () => {
    const [a, b] = await Promise.all([makeBundle(USER_A, 1), makeBundle(USER_B, 4)]);
    await Promise.all([
      saveAccountBundle({ userId: USER_A, generation: 1, bundle: a.bundle }),
      saveAccountBundle({ userId: USER_B, generation: 4, bundle: b.bundle }),
    ]);

    const accountA = (await loadAccount(USER_A))!;
    const accountB = (await loadAccount(USER_B))!;
    expect(equalBytes(accountA.identityPublicRaw, a.identity.publicRaw)).toBe(true);
    expect(equalBytes(accountA.identityPublicRaw, accountB.identityPublicRaw)).toBe(false);
    expect(equalBytes(accountA.receiptDigestKey, accountB.receiptDigestKey)).toBe(false);
    expect(accountB.generation).toBe(4);

    expect(equalBytes((await exportAccountBundle(USER_B))!, b.bundle)).toBe(true);
    expect(equalBytes((await exportAccountBundle(USER_A))!, a.bundle)).toBe(true);
    expect(await loadAccount("99999999-9999-4999-8999-999999999999")).toBeNull();
    expect(await exportAccountBundle("99999999-9999-4999-8999-999999999999")).toBeNull();
  });

  it("isolates colliding groups and peers across accounts", async () => {
    const rawA = new Uint8Array(32).fill(1);
    const rawB = new Uint8Array(32).fill(2);
    await Promise.all([
      saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 4, raw: rawA }),
      saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 4, raw: rawB }),
    ]);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 4 }))!,
      rawA,
    )).toBe(true);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_B, groupId: GROUP_ID, epoch: 4 }))!,
      rawB,
    )).toBe(true);
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([4]);
    expect(await listEpochs(USER_B, GROUP_ID)).toEqual([4]);

    const pinA = new Uint8Array(32).fill(3);
    const pinB = new Uint8Array(32).fill(4);
    await advancePin(USER_A, { userId: PEER, generation: 1, identityPublicRaw: pinA });
    await advancePin(USER_B, { userId: PEER, generation: 1, identityPublicRaw: pinB });
    expect(await getPin(USER_A, PEER)).toEqual({ generation: 1, identityPublicRaw: pinA });
    expect(await getPin(USER_B, PEER)).toEqual({ generation: 1, identityPublicRaw: pinB });
    expect(await getVerificationPin(USER_A, PEER, 1)).toEqual({
      userId: PEER,
      generation: 1,
      identityPublicRaw: pinA,
    });
    expect(await getVerificationPin(USER_B, PEER, 1)).toEqual({
      userId: PEER,
      generation: 1,
      identityPublicRaw: pinB,
    });
  });

  it("advances pins forward without replacing bytes at the same generation", async () => {
    const identityPublicRaw = new Uint8Array(32).fill(1);
    const first = { userId: USER_A, generation: 1, identityPublicRaw };
    const next = { ...first, generation: 2 };
    expect(await getPin(USER_A, USER_A)).toBeNull();
    await expect(advancePin(USER_A, first)).resolves.toBe("advanced");
    await expect(advancePin(USER_A, first)).resolves.toBe("unchanged");
    await expect(advancePin(USER_A, { ...first, identityPublicRaw: new Uint8Array(32) })).resolves.toBe("refused");
    expect(await getPin(USER_A, USER_A)).toEqual({ generation: 1, identityPublicRaw });
    expect(await getVerificationPin(USER_A, USER_A, 1)).toEqual(first);
    await expect(Promise.all([advancePin(USER_A, next), advancePin(USER_A, first)])).resolves.toEqual([
      "advanced",
      "refused",
    ]);
    expect(await getPin(USER_A, USER_A)).toEqual({ generation: 2, identityPublicRaw });
  });

  it("keeps verification pins per user and generation and records them on advancePin", async () => {
    const { identity: pinnedA } = await makeBundle(USER_A, 1);
    const { identity: pinnedB } = await makeBundle(USER_B, 3);

    expect(await getVerificationPin(USER_A, USER_A, 1)).toBeNull();
    await advancePin(USER_A, { userId: USER_A, generation: 1, identityPublicRaw: pinnedA.publicRaw });
    const fromWrapPin = await getVerificationPin(USER_A, USER_A, 1);
    expect(fromWrapPin?.generation).toBe(1);
    expect(equalBytes(fromWrapPin!.identityPublicRaw, pinnedA.publicRaw)).toBe(true);
    expect(await getVerificationPin(USER_A, USER_A, 2)).toBeNull();

    const other = await makeBundle(USER_A, 2);
    await setVerificationPin(USER_A, {
      userId: USER_A,
      generation: 2,
      identityPublicRaw: other.identity.publicRaw,
    });
    expect(equalBytes(
      (await getVerificationPin(USER_A, USER_A, 2))!.identityPublicRaw,
      other.identity.publicRaw,
    )).toBe(true);
    expect(equalBytes(
      (await getVerificationPin(USER_A, USER_A, 1))!.identityPublicRaw,
      pinnedA.publicRaw,
    )).toBe(true);

    await setVerificationPin(USER_A, {
      userId: USER_B,
      generation: 3,
      identityPublicRaw: pinnedB.publicRaw,
    });
    expect(equalBytes(
      (await getVerificationPin(USER_A, USER_B, 3))!.identityPublicRaw,
      pinnedB.publicRaw,
    )).toBe(true);
    expect(await getVerificationPin(USER_B, USER_B, 3)).toBeNull();

    await setVerificationPin(USER_A, {
      userId: USER_A,
      generation: 2,
      identityPublicRaw: pinnedA.publicRaw,
    });
    expect(equalBytes(
      (await getVerificationPin(USER_A, USER_A, 2))!.identityPublicRaw,
      pinnedA.publicRaw,
    )).toBe(true);
    await expect(setVerificationPin(USER_A, {
      userId: USER_A,
      generation: 0,
      identityPublicRaw: pinnedA.publicRaw,
    })).rejects.toBeInstanceOf(CryptoError);
  });

  it("rejects a stored pin whose identity key is not bytes as malformed", async () => {
    await advancePin(USER_A, { userId: USER_A, generation: 1, identityPublicRaw: new Uint8Array(32).fill(1) });
    await putRawRow(USER_A, "pins", {
      userId: USER_A,
      generation: 1,
      identityPublicRaw: Array.from(new Uint8Array(32).fill(1)),
    });
    await expect(getPin(USER_A, USER_A)).rejects.toMatchObject({ code: "malformed" });
  });

  it.each([
    ["another user", { userId: USER_B, generation: 1 }],
    ["another generation", { userId: USER_A, generation: 2 }],
  ])("rejects a verification pin whose row names %s instead of its key", async (_label, identity) => {
    await getVerificationPin(USER_A, USER_A, 1);
    await putRawRow(
      USER_A,
      "verification",
      { ...identity, identityPublicRaw: new Uint8Array(32).fill(5) },
      `${USER_A}:1`,
    );
    await expect(getVerificationPin(USER_A, USER_A, 1)).rejects.toMatchObject({ code: "malformed" });
  });

  it("reads a stored pin that carries extra keys", async () => {
    await advancePin(USER_A, { userId: USER_A, generation: 1, identityPublicRaw: new Uint8Array(32).fill(1) });
    await putRawRow(USER_A, "pins", {
      userId: USER_A,
      generation: 1,
      identityPublicRaw: new Uint8Array(32).fill(1),
      extra: "kept",
    });
    expect(await getPin(USER_A, USER_A)).toEqual({ generation: 1, identityPublicRaw: new Uint8Array(32).fill(1) });
  });

  it("erases only the wiped account", async () => {
    const { identity, bundle } = await makeBundle(USER_A, 1);
    const other = await makeBundle(USER_B, 2);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle });
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(3) });
    await advancePin(USER_A, { userId: USER_A, generation: 1, identityPublicRaw: identity.publicRaw });
    await setVerificationPin(USER_A, {
      userId: USER_B,
      generation: 2,
      identityPublicRaw: identity.publicRaw,
    });
    await saveAccountBundle({ userId: USER_B, generation: 2, bundle: other.bundle });
    await saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(4) });

    await wipeKeystore(USER_A);

    const names = (await indexedDB.databases()).map((info) => info.name);
    expect(names).not.toContain(databaseNameFor(USER_A));
    expect(names).toContain(databaseNameFor(USER_B));
    expect(await loadAccount(USER_A)).toBeNull();
    expect(await exportAccountBundle(USER_A)).toBeNull();
    expect(await getPin(USER_A, USER_A)).toBeNull();
    expect(await getVerificationPin(USER_A, USER_B, 2)).toBeNull();
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([]);
    expect((await loadAccount(USER_B))!.generation).toBe(2);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_B, groupId: GROUP_ID, epoch: 1 }))!,
      new Uint8Array(32).fill(4),
    )).toBe(true);

    const fresh = await makeBundle(USER_A, 5);
    await saveAccountBundle({ userId: USER_A, generation: 5, bundle: fresh.bundle });
    expect((await loadAccount(USER_A))!.generation).toBe(5);
  });

  it("closes one account's connection without erasing either account's keys", async () => {
    const [a, b] = await Promise.all([makeBundle(USER_A, 1), makeBundle(USER_B, 2)]);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle: a.bundle });
    await saveAccountBundle({ userId: USER_B, generation: 2, bundle: b.bundle });
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(2) });

    await closeKeystore(USER_A);

    const names = (await indexedDB.databases()).map((info) => info.name);
    expect(names).toContain(databaseNameFor(USER_A));
    expect(names).toContain(databaseNameFor(USER_B));
    expect(equalBytes((await exportAccountBundle(USER_A))!, a.bundle)).toBe(true);
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([1]);
    expect(equalBytes((await exportAccountBundle(USER_B))!, b.bundle)).toBe(true);
  });

  it("creates an account's database at version 1 with every store", async () => {
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(5) });
    await advancePin(USER_A, {
      userId: USER_A,
      generation: 1,
      identityPublicRaw: new Uint8Array(32).fill(6),
    });

    const opened = Promise.withResolvers<{ version: number; stores: string[] }>();
    const request = indexedDB.open(databaseNameFor(USER_A));
    request.onsuccess = () => {
      const database = request.result;
      const stores = ["account", "approval", "device", "epochs", "handover", "pins", "verification"].filter(
        (store) => database.objectStoreNames.contains(store),
      );
      database.close();
      opened.resolve({ version: database.version, stores });
    };
    request.onerror = () => opened.reject(request.error);
    const { version, stores } = await opened.promise;
    expect(version).toBe(1);
    expect(stores).toEqual(["account", "approval", "device", "epochs", "handover", "pins", "verification"]);

    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([1]);
    expect((await getPin(USER_A, USER_A))?.generation).toBe(1);
    expect(await getVerificationPin(USER_A, USER_A, 1)).not.toBeNull();
  });

  it("closes its connection on versionchange so another tab's upgrade is not blocked", async () => {
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(7) });
    await saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(7) });

    const upgraded = Promise.withResolvers<boolean>();
    const request = indexedDB.open(databaseNameFor(USER_A), 99);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
    };
    request.onsuccess = () => {
      request.result.close();
      upgraded.resolve(blocked);
    };
    request.onerror = () => upgraded.reject(request.error);

    expect(await upgraded.promise).toBe(false);
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_B, groupId: GROUP_ID, epoch: 1 }))!,
      new Uint8Array(32).fill(7),
    )).toBe(true);
  });

  it("never reopens a database another connection deleted mid-operation", async () => {
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(6) });

    const subtle = globalThis.crypto.subtle;
    const prototype = Object.getPrototypeOf(subtle) as SubtleCrypto;
    const originalEncrypt = prototype.encrypt;
    const sealing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const encrypt = vi.spyOn(prototype, "encrypt");
    encrypt.mockImplementation(async (...args: Parameters<typeof originalEncrypt>) => {
      sealing.resolve();
      await release.promise;
      return originalEncrypt.apply(subtle, args);
    });

    const saved = saveEpochKey({
      ownerId: USER_A,
      groupId: GROUP_ID,
      epoch: 2,
      raw: new Uint8Array(32).fill(7),
    });
    await sealing.promise;

    const deleted = Promise.withResolvers<void>();
    const request = indexedDB.deleteDatabase(databaseNameFor(USER_A));
    request.onsuccess = () => deleted.resolve();
    request.onerror = () => deleted.reject(request.error);
    request.onblocked = () => deleted.reject(new Error("the deletion was blocked"));
    await deleted.promise;

    release.resolve();
    await expect(saved).rejects.toThrow();
    encrypt.mockRestore();

    expect((await indexedDB.databases()).map((info) => info.name)).not.toContain(databaseNameFor(USER_A));
  });

  it("reports a blocked wipe instead of claiming erasure", async () => {
    await saveEpochKey({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(9) });

    const holder = indexedDB.open(databaseNameFor(USER_A));
    const held = Promise.withResolvers<IDBDatabase>();
    holder.onsuccess = () => held.resolve(holder.result);
    const database = await held.promise;

    const wipe = wipeKeystore(USER_A);
    await expect(wipe).rejects.toMatchObject({ code: "locked" });

    expect((await indexedDB.databases()).map((info) => info.name)).toContain(databaseNameFor(USER_A));
    await expect(loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1 })).rejects.toMatchObject({
      code: "locked",
    });

    database.close();
    await wipeKeystore(USER_A);
    expect((await indexedDB.databases()).map((info) => info.name)).not.toContain(databaseNameFor(USER_A));
  });

  it("runs a mutation queued before a wipe and never resurrects the account's database", async () => {
    await saveEpochKey({ ownerId: USER_B, groupId: GROUP_ID, epoch: 2, raw: new Uint8Array(32).fill(8) });

    const saved = saveEpochKey({
      ownerId: USER_A,
      groupId: GROUP_ID,
      epoch: 1,
      raw: new Uint8Array(32).fill(5),
    });
    const wiped = wipeKeystore(USER_A);
    await Promise.all([saved, wiped]);

    expect((await indexedDB.databases()).map((info) => info.name)).not.toContain(databaseNameFor(USER_A));
    expect(await listEpochs(USER_A, GROUP_ID)).toEqual([]);
    expect(await loadEpochKeyBytes({ ownerId: USER_A, groupId: GROUP_ID, epoch: 1 })).toBeNull();
    expect(equalBytes(
      (await loadEpochKeyBytes({ ownerId: USER_B, groupId: GROUP_ID, epoch: 2 }))!,
      new Uint8Array(32).fill(8),
    )).toBe(true);
  });

  it("keeps a staged successor sealed to its device, target and expected generation until cleared or wiped", async () => {
    const { bundle } = await makeBundle(USER_A, 3);
    const staged = { userId: USER_A, deviceId: "device-b", expectedGeneration: 2, successorBundle: bundle };
    await expect(savePendingDeviceHandover({ ...staged, expectedGeneration: 3 })).rejects.toBeInstanceOf(CryptoError);
    await savePendingDeviceHandover(staged);

    const loaded = await loadPendingDeviceHandover(USER_A);
    expect(loaded).toMatchObject({ userId: USER_A, deviceId: "device-b", expectedGeneration: 2 });
    expect(equalBytes(loaded!.successorBundle, bundle)).toBe(true);
    expect(await loadPendingDeviceHandover(USER_B)).toBeNull();

    const retargeted = Promise.withResolvers<void>();
    const open = indexedDB.open(databaseNameFor(USER_A));
    open.onsuccess = () => {
      const store = open.result.transaction("handover", "readwrite").objectStore("handover");
      const read = store.get(USER_A);
      read.onsuccess = () => {
        store.put({ ...read.result, deviceId: "device-c" }).onsuccess = () => {
          open.result.close();
          retargeted.resolve();
        };
      };
    };
    await retargeted.promise;
    await expect(loadPendingDeviceHandover(USER_A)).rejects.toThrow();

    await savePendingDeviceHandover(staged);
    await clearPendingDeviceHandover(USER_A);
    expect(await loadPendingDeviceHandover(USER_A)).toBeNull();
    await savePendingDeviceHandover(staged);
    await wipeKeystore(USER_A);
    expect(await loadPendingDeviceHandover(USER_A)).toBeNull();
  });

  it("stores a staged device approval until it is cleared or the keystore is wiped", async () => {
    await wipeKeystore(USER_C);
    await savePendingDeviceApproval(pendingApproval(USER_C));

    const loaded = await loadPendingDeviceApproval(USER_C);
    expect(loaded).toMatchObject({ userId: USER_C, requestId: REQUEST_ID });
    expect(loaded?.ephemeralPublicRaw).toEqual(new Uint8Array(32).fill(7));
    expect(loaded?.requesterNonce).toEqual(new Uint8Array(32).fill(8));
    expect(loaded?.requesterPkcs8).toEqual(utf8("requester-pkcs8"));
    await expect(loadPendingDeviceApproval(USER_B)).resolves.toBeNull();

    await clearPendingDeviceApproval(USER_C);
    await expect(loadPendingDeviceApproval(USER_C)).resolves.toBeNull();

    await savePendingDeviceApproval(pendingApproval(USER_C));
    await wipeKeystore(USER_C);
    await expect(loadPendingDeviceApproval(USER_C)).resolves.toBeNull();
  });

  it("refuses to stage a device approval without a request id or a 32-byte ephemeral key", async () => {
    await wipeKeystore(USER_C);

    await expect(
      savePendingDeviceApproval({ ...pendingApproval(USER_C), ephemeralPublicRaw: new Uint8Array(31) }),
    ).rejects.toMatchObject({ code: "malformed" });
    await expect(savePendingDeviceApproval({ ...pendingApproval(USER_C), requestId: "" })).rejects.toMatchObject({
      code: "malformed",
    });
    await expect(loadPendingDeviceApproval(USER_C)).resolves.toBeNull();
  });

  it("refuses a staged device approval whose sealed copy was moved to another request", async () => {
    await wipeKeystore(USER_C);
    await savePendingDeviceApproval(pendingApproval(USER_C));

    const moved = Promise.withResolvers<void>();
    const open = indexedDB.open(databaseNameFor(USER_C));
    open.onsuccess = () => {
      const store = open.result.transaction("approval", "readwrite").objectStore("approval");
      const read = store.get(USER_C);
      read.onsuccess = () => {
        store.put({ ...read.result, requestId: "moved-request" }).onsuccess = () => {
          open.result.close();
          moved.resolve();
        };
      };
    };
    await moved.promise;

    await expect(loadPendingDeviceApproval(USER_C)).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("sweeps a staged device approval once its expiry has passed", async () => {
    await wipeKeystore(USER_C);
    const record = pendingApproval(USER_C);
    await savePendingDeviceApproval(record);
    const expiry = Date.parse(record.expiresAt);

    await clearExpiredPendingDeviceApproval(USER_C, expiry - 1);
    await expect(loadPendingDeviceApproval(USER_C)).resolves.not.toBeNull();
    await clearExpiredPendingDeviceApproval(USER_C, expiry);
    await expect(loadPendingDeviceApproval(USER_C)).resolves.toBeNull();
  });
});
