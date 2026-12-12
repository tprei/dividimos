import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { randomBytes } from "@/lib/e2ee/hash";
import {
  __resetWebPushPreviewStoreForTests,
  closeWebPushPreviewSession,
  readWebPushPreviewOpening,
  readWebPushPreviewSession,
  replaceWebPushPreviewKeys,
} from "@/lib/push/web-push-preview-store";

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
    const extractable = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", true, ["encrypt", "decrypt"]);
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
