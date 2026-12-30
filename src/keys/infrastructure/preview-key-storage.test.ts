import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { randomBytes } from "@/keys/infrastructure/hash";
import {
  __resetWebPushPreviewStoreForTests,
  WEB_PUSH_PREVIEW_ACTIVE_STORE,
  WEB_PUSH_PREVIEW_KEYS_STORE,
  closeWebPushPreviewSession,
  openWebPushPreviewDatabase,
  readWebPushPreviewOpening,
  readWebPushPreviewSession,
  replaceWebPushPreviewKeys,
} from "@/keys/infrastructure/preview-key-storage";

const NAMESPACE = "https://db.example.com";
const USER = "0d9c5a3f-2f6f-4d0e-8f7a-9b1c2d3e4f5a";
const OTHER_USER = "11111111-1111-4111-8111-111111111111";
const GROUP = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_GROUP = "0b7a6d3e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";

async function entry(groupId: string, epoch: number) {
  return { groupId, epoch, key: await importAeadKey(randomBytes(32)) };
}

async function openingFor(userId: string, groupId: string, epoch: number) {
  return readWebPushPreviewOpening({ namespace: NAMESPACE, userId, groupId, epoch });
}

async function rawRequest<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openWebPushPreviewDatabase();
  const pending = run(database.transaction(storeName, mode).objectStore(storeName));
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  pending.onsuccess = () => resolve(pending.result);
  pending.onerror = () => reject(pending.error);
  return promise;
}

async function putRaw(storeName: string, record: object): Promise<void> {
  await rawRequest(storeName, "readwrite", (store) => store.put(record));
}

function storedKeys(): Promise<IDBValidKey[]> {
  return rawRequest(WEB_PUSH_PREVIEW_KEYS_STORE, "readonly", (store) => store.getAllKeys());
}

beforeEach(async () => {
  __resetWebPushPreviewStoreForTests();
  // The fake database outlives each test, so sign out the accounts these tests write to.
  await Promise.all([USER, OTHER_USER].map((userId) => closeWebPushPreviewSession({ namespace: NAMESPACE, userId })));
});

describe("web push preview session", () => {
  it("replacing the key set enables the account's session for its namespace", async () => {
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [] });
    expect(await readWebPushPreviewSession({ namespace: NAMESPACE, userId: USER })).toEqual({
      namespace: NAMESPACE,
      userId: USER,
      enabled: true,
    });
    expect(await readWebPushPreviewSession({ namespace: "https://other.example.com", userId: USER })).toBeNull();
  });

  it("closing removes the active record and only that account's keys", async () => {
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [await entry(GROUP, 1)] });
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: OTHER_USER, keys: [await entry(GROUP, 1)] });

    await closeWebPushPreviewSession({ namespace: NAMESPACE, userId: USER });

    expect(await readWebPushPreviewSession({ namespace: NAMESPACE, userId: USER })).toBeNull();
    expect((await openingFor(USER, GROUP, 1)).key).toBeNull();
    expect((await readWebPushPreviewSession({ namespace: NAMESPACE, userId: OTHER_USER }))?.enabled).toBe(true);
    expect((await openingFor(OTHER_USER, GROUP, 1)).key).not.toBeNull();
  });

  it("rejects a malformed account scope", async () => {
    await expect(replaceWebPushPreviewKeys({ namespace: "", userId: USER, keys: [] })).rejects.toThrow();
    await expect(
      replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER.toUpperCase(), keys: [] }),
    ).rejects.toThrow();
  });
});

describe("web push preview key storage", () => {
  it("drops this account's stale epochs and other groups, and leaves other accounts alone", async () => {
    await replaceWebPushPreviewKeys({
      namespace: NAMESPACE,
      userId: USER,
      keys: [await entry(GROUP, 1), await entry(OTHER_GROUP, 1)],
    });
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: OTHER_USER, keys: [await entry(GROUP, 1)] });
    expect((await openingFor(USER, OTHER_GROUP, 1)).key).not.toBeNull();

    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [await entry(GROUP, 2)] });

    expect((await openingFor(USER, GROUP, 1)).key).toBeNull();
    expect((await openingFor(USER, OTHER_GROUP, 1)).key).toBeNull();
    expect((await openingFor(USER, GROUP, 2)).key).not.toBeNull();
    expect((await openingFor(OTHER_USER, GROUP, 1)).key).not.toBeNull();
  });

  it("rejects extractable keys, non-canonical group ids and non-positive epochs, storing none of the batch", async () => {
    const extractable = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", true, [
      "encrypt",
      "decrypt",
    ]);
    const invalid = [
      { groupId: GROUP, epoch: 1, key: extractable },
      { groupId: GROUP.toUpperCase(), epoch: 1, key: await importAeadKey(randomBytes(32)) },
      { groupId: GROUP, epoch: 0, key: await importAeadKey(randomBytes(32)) },
    ];
    for (const bad of invalid) {
      await expect(
        replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [await entry(OTHER_GROUP, 1), bad] }),
      ).rejects.toThrow();
    }
    expect(await readWebPushPreviewSession({ namespace: NAMESPACE, userId: USER })).toBeNull();
    expect((await openingFor(USER, OTHER_GROUP, 1)).key).toBeNull();
  });

  it("reports no key and no session for an unknown account", async () => {
    const opening = await openingFor(OTHER_USER, GROUP, 1);
    expect(opening).toEqual({ active: null, key: null });
  });
});

describe("web push preview stored records", () => {
  it("treats an active record whose enabled flag is not a boolean as no session", async () => {
    await putRaw(WEB_PUSH_PREVIEW_ACTIVE_STORE, { namespace: NAMESPACE, userId: USER, enabled: "yes" });
    expect(await readWebPushPreviewSession({ namespace: NAMESPACE, userId: USER })).toBeNull();
    expect((await openingFor(USER, GROUP, 1)).active).toBeNull();
  });

  it("reads an active record with extra fields as the session it names", async () => {
    await putRaw(WEB_PUSH_PREVIEW_ACTIVE_STORE, { namespace: NAMESPACE, userId: USER, enabled: true, extra: 1 });
    expect(await readWebPushPreviewSession({ namespace: NAMESPACE, userId: USER })).toEqual({
      namespace: NAMESPACE,
      userId: USER,
      enabled: true,
    });
  });

  it("does not open stored key material that is not a nonextractable AES key", async () => {
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [await entry(GROUP, 3)] });
    const extractable = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", true, [
      "encrypt",
      "decrypt",
    ]);
    await putRaw(WEB_PUSH_PREVIEW_KEYS_STORE, {
      namespace: NAMESPACE,
      userId: USER,
      groupId: GROUP,
      epoch: 1,
      key: "not a key",
    });
    await putRaw(WEB_PUSH_PREVIEW_KEYS_STORE, {
      namespace: NAMESPACE,
      userId: USER,
      groupId: GROUP,
      epoch: 2,
      key: extractable,
    });

    expect((await openingFor(USER, GROUP, 1)).key).toBeNull();
    expect((await openingFor(USER, GROUP, 2)).key).toBeNull();
    expect((await openingFor(USER, GROUP, 3)).key).not.toBeNull();
  });

  it("replaces malformed and unwanted stored keys and leaves other accounts' rows alone", async () => {
    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: OTHER_USER, keys: [await entry(GROUP, 3)] });
    await putRaw(WEB_PUSH_PREVIEW_KEYS_STORE, {
      namespace: NAMESPACE,
      userId: USER,
      groupId: GROUP,
      epoch: 3,
      key: "not a key",
    });
    await putRaw(WEB_PUSH_PREVIEW_KEYS_STORE, {
      namespace: NAMESPACE,
      userId: USER,
      groupId: GROUP,
      epoch: "7",
      key: await importAeadKey(randomBytes(32)),
    });

    await replaceWebPushPreviewKeys({ namespace: NAMESPACE, userId: USER, keys: [await entry(GROUP, 7)] });

    const keys = await storedKeys();
    expect(keys).toHaveLength(2);
    expect(keys).toContainEqual([NAMESPACE, USER, GROUP, 7]);
    expect(keys).toContainEqual([NAMESPACE, OTHER_USER, GROUP, 3]);
  });
});
