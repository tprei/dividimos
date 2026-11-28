import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { getSupabaseStorageNamespace } from "@/lib/supabase/client";
import { aeadOpen, aeadSeal, importAeadKey } from "./aead";
import { equalBytes, fromUtf8, utf8 } from "./bytes";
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
  exportAccountBundle,
  getPin,
  listEpochs,
  loadAccount,
  loadEpochKey,
  loadEpochKeyBytes,
  saveAccountBundle,
  saveEpochKey,
  setPin,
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
  const request = indexedDB.open(DATABASE_NAME, 1);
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

  it("reads and overwrites pins", async () => {
    const { identity } = await makeBundle(USER_A, 1);
    expect(await getPin(USER_A)).toBeNull();

    await setPin({ userId: USER_A, generation: 1, identityPublicRaw: identity.publicRaw });
    const pin = await getPin(USER_A);
    expect(pin?.generation).toBe(1);
    expect(equalBytes(pin?.identityPublicRaw ?? new Uint8Array(), identity.publicRaw)).toBe(true);

    await setPin({ userId: USER_A, generation: 2, identityPublicRaw: identity.publicRaw });
    expect((await getPin(USER_A))?.generation).toBe(2);
  });

  it("wipes accounts, epochs and pins", async () => {
    const { identity, bundle } = await makeBundle(USER_A, 1);
    await saveAccountBundle({ userId: USER_A, generation: 1, bundle });
    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(3) });
    await setPin({ userId: USER_A, generation: 1, identityPublicRaw: identity.publicRaw });

    await wipeKeystore();

    const names = (await indexedDB.databases()).map((info) => info.name);
    expect(names).not.toContain(DATABASE_NAME);
    expect(await loadAccount(USER_A)).toBeNull();
    expect(await exportAccountBundle(USER_A)).toBeNull();
    expect(await listEpochs(GROUP_ID)).toEqual([]);
    expect(await getPin(USER_A)).toBeNull();

    await saveEpochKey({ groupId: GROUP_ID, epoch: 1, raw: new Uint8Array(32).fill(4) });
    expect(equalBytes(
      (await loadEpochKeyBytes({ groupId: GROUP_ID, epoch: 1 }))!,
      new Uint8Array(32).fill(4),
    )).toBe(true);
  });
});
