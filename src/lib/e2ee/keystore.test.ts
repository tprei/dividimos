import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { getSupabaseStorageNamespace } from "@/lib/supabase/client";
import { aeadOpen, aeadSeal, importAeadKey } from "./aead";
import { equalBytes, fromUtf8, utf8 } from "./bytes";
import { E2eeError } from "./errors";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal } from "./hpke";
import {
  type KeyPairBytes,
  generateIdentityKeyPair,
  sign,
  verifySignature,
} from "./identity";
import {
  accountBundleBytes,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
} from "./labels";
import {
  advancePin,
  clearPendingDeviceHandover,
  exportAccountBundle,
  getPin,
  getVerificationPin,
  listEpochs,
  loadAccount,
  loadPendingDeviceHandover,
  loadEpochKey,
  loadEpochKeyBytes,
  saveAccountBundle,
  saveEpochKey,
  savePendingDeviceHandover,
  setVerificationPin,
  wipeKeystore,
  type UnlockedAccount,
} from "./keystore";

const DATABASE_NAME = `dividimos-keys:${getSupabaseStorageNamespace()}`;
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";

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
    bundle: accountBundleBytes(userId, generation, identity.privatePkcs8, encryption.privatePkcs8),
  };
}

function readStoredDeviceKey(): Promise<CryptoKey | undefined> {
  const { promise, resolve, reject } = Promise.withResolvers<CryptoKey | undefined>();
  const request = indexedDB.open(DATABASE_NAME);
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

describe("keystore", () => {
  beforeEach(async () => {
    await wipeKeystore();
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

    const deviceKey = await readStoredDeviceKey();
    expect(deviceKey).toBeInstanceOf(CryptoKey);
    expect(deviceKey?.extractable).toBe(false);
    expect((deviceKey?.algorithm as AesKeyAlgorithm).length).toBe(256);
  });

  it("roundtrips epoch keys", async () => {
    const raw = new Uint8Array(32).fill(7);
    await saveEpochKey({ groupId: GROUP_ID, epoch: 2, raw });

    const key = await loadEpochKey({ groupId: GROUP_ID, epoch: 2 });
    expect(key).not.toBeNull();
    const sealed = await aeadSeal(key!, utf8("lançamento"), utf8("ledger"));
    const opened = await aeadOpen(key!, sealed, utf8("ledger"));
    expect(fromUtf8(opened)).toBe("lançamento");

    expect(equalBytes((await loadEpochKeyBytes({ groupId: GROUP_ID, epoch: 2 }))!, raw)).toBe(true);
    expect(await loadEpochKey({ groupId: GROUP_ID, epoch: 9 })).toBeNull();
    expect(await loadEpochKeyBytes({ groupId: GROUP_ID, epoch: 9 })).toBeNull();
    expect(await loadEpochKey({ groupId: "outro", epoch: 2 })).toBeNull();

    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw });
    await saveEpochKey({ groupId: GROUP_ID, epoch: 7, raw });
    expect(await listEpochs(GROUP_ID)).toEqual([1, 2, 7]);
    expect(await listEpochs("outro")).toEqual([]);
  });

  it("uses one device key across concurrent first saves", async () => {
    const [a, b] = await Promise.all([makeBundle(USER_A, 1), makeBundle(USER_B, 1)]);
    await Promise.all([
      saveAccountBundle({ userId: USER_A, generation: 1, bundle: a.bundle }),
      saveAccountBundle({ userId: USER_B, generation: 1, bundle: b.bundle }),
      saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(1) }),
    ]);

    const accountA = await loadAccount(USER_A);
    const accountB = await loadAccount(USER_B);
    expect(accountA?.userId).toBe(USER_A);
    expect(accountB?.userId).toBe(USER_B);
    expect(await loadEpochKey({ groupId: GROUP_ID, epoch: 1 })).not.toBeNull();

    const deviceKey = await readStoredDeviceKey();
    expect(deviceKey).toBeInstanceOf(CryptoKey);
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

  it("advances pins forward without replacing bytes at the same generation", async () => {
    const identityPublicRaw = new Uint8Array(32).fill(1);
    const first = { userId: USER_A, generation: 1, identityPublicRaw };
    const next = { ...first, generation: 2 };
    expect(await getPin(USER_A)).toBeNull();
    await expect(advancePin(first)).resolves.toBe("advanced");
    await expect(advancePin(first)).resolves.toBe("unchanged");
    await expect(advancePin({ ...first, identityPublicRaw: new Uint8Array(32) })).resolves.toBe("refused");
    expect(await getPin(USER_A)).toEqual({ generation: 1, identityPublicRaw });
    expect(await getVerificationPin(USER_A, 1)).toEqual(first);
    await expect(Promise.all([advancePin(next), advancePin(first)])).resolves.toEqual(["advanced", "refused"]);
    expect(await getPin(USER_A)).toEqual({ generation: 2, identityPublicRaw });
  });

  it("keeps verification pins per user and generation and records them on advancePin", async () => {
    const { identity: pinnedA } = await makeBundle(USER_A, 1);
    const { identity: pinnedB } = await makeBundle(USER_B, 3);

    expect(await getVerificationPin(USER_A, 1)).toBeNull();
    await advancePin({ userId: USER_A, generation: 1, identityPublicRaw: pinnedA.publicRaw });
    const fromWrapPin = await getVerificationPin(USER_A, 1);
    expect(fromWrapPin?.generation).toBe(1);
    expect(equalBytes(fromWrapPin!.identityPublicRaw, pinnedA.publicRaw)).toBe(true);
    expect(await getVerificationPin(USER_A, 2)).toBeNull();

    const other = await makeBundle(USER_A, 2);
    await setVerificationPin({ userId: USER_A, generation: 2, identityPublicRaw: other.identity.publicRaw });
    expect(equalBytes((await getVerificationPin(USER_A, 2))!.identityPublicRaw, other.identity.publicRaw)).toBe(true);
    expect(equalBytes((await getVerificationPin(USER_A, 1))!.identityPublicRaw, pinnedA.publicRaw)).toBe(true);

    await setVerificationPin({ userId: USER_B, generation: 3, identityPublicRaw: pinnedB.publicRaw });
    expect(equalBytes((await getVerificationPin(USER_B, 3))!.identityPublicRaw, pinnedB.publicRaw)).toBe(true);

    await setVerificationPin({ userId: USER_A, generation: 2, identityPublicRaw: pinnedA.publicRaw });
    expect(equalBytes((await getVerificationPin(USER_A, 2))!.identityPublicRaw, pinnedA.publicRaw)).toBe(true);
    await expect(setVerificationPin({ userId: USER_A, generation: 0, identityPublicRaw: pinnedA.publicRaw })).rejects.toBeInstanceOf(E2eeError);
  });

  it("wipes accounts, epochs and pins", async () => {
    const { identity, bundle } = await makeBundle(USER_A, 1);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle });
    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(3) });
    await advancePin({ userId: USER_A, generation: 1, identityPublicRaw: identity.publicRaw });
    await setVerificationPin({ userId: USER_B, generation: 2, identityPublicRaw: identity.publicRaw });

    await wipeKeystore();

    const names = (await indexedDB.databases()).map((info) => info.name);
    expect(names).not.toContain(DATABASE_NAME);
    expect(await loadAccount(USER_A)).toBeNull();
    expect(await exportAccountBundle(USER_A)).toBeNull();
    expect(await listEpochs(GROUP_ID)).toEqual([]);
    expect(await getPin(USER_A)).toBeNull();
    expect(await getVerificationPin(USER_A, 1)).toBeNull();
    expect(await getVerificationPin(USER_B, 2)).toBeNull();

    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(4) });
    expect(equalBytes(
      (await loadEpochKeyBytes({ groupId: GROUP_ID, epoch: 1 }))!,
      new Uint8Array(32).fill(4),
    )).toBe(true);
  });

  it("keeps a staged successor sealed to its device, target and expected generation until cleared or wiped", async () => {
    const { bundle } = await makeBundle(USER_A, 3);
    const staged = { userId: USER_A, deviceId: "device-b", expectedGeneration: 2, successorBundle: bundle };
    await expect(savePendingDeviceHandover({ ...staged, expectedGeneration: 3 })).rejects.toBeInstanceOf(E2eeError);
    await savePendingDeviceHandover(staged);

    const loaded = await loadPendingDeviceHandover(USER_A);
    expect(loaded).toMatchObject({ userId: USER_A, deviceId: "device-b", expectedGeneration: 2 });
    expect(equalBytes(loaded!.successorBundle, bundle)).toBe(true);
    expect(await loadPendingDeviceHandover(USER_B)).toBeNull();

    const retargeted = Promise.withResolvers<void>();
    const open = indexedDB.open(DATABASE_NAME);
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
    await wipeKeystore();
    expect(await loadPendingDeviceHandover(USER_A)).toBeNull();
  });

  it("upgrades a v1 database in place without losing stored rows", async () => {
    const created = Promise.withResolvers<void>();
    const create = indexedDB.open(DATABASE_NAME, 1);
    create.onupgradeneeded = () => {
      const database = create.result;
      database.createObjectStore("device");
      database.createObjectStore("account", { keyPath: "userId" });
      database.createObjectStore("epochs");
      database.createObjectStore("pins", { keyPath: "userId" });
    };
    create.onsuccess = () => {
      create.result.close();
      created.resolve();
    };
    create.onerror = () => created.reject(create.error);
    await created.promise;

    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(5) });
    await advancePin({ userId: USER_A, generation: 1, identityPublicRaw: new Uint8Array(32).fill(6) });

    expect(await listEpochs(GROUP_ID)).toEqual([1]);
    expect((await getPin(USER_A))?.generation).toBe(1);
    expect(await getVerificationPin(USER_A, 1)).not.toBeNull();
  });

  it("closes its connection on versionchange so another tab's upgrade is not blocked", async () => {
    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(7) });

    const upgraded = Promise.withResolvers<boolean>();
    const request = indexedDB.open(DATABASE_NAME, 99);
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
  });

  it("resolves a wipe that is blocked by another open connection", async () => {
    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(9) });

    const holder = indexedDB.open(DATABASE_NAME);
    const held = Promise.withResolvers<IDBDatabase>();
    holder.onsuccess = () => held.resolve(holder.result);
    const database = await held.promise;

    await wipeKeystore();

    database.close();
  });
});
