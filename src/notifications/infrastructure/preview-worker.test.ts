import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "@/keys/infrastructure/hash";
import { type SealedPushPreview, sealWebPushPreview } from "@/notifications/infrastructure/sealed-preview";
import { deriveWebPushPreviewKey } from "@/keys/infrastructure/preview-key";
import { type WebPushPreviewBinding, openWebPushPreview } from "@/notifications/infrastructure/preview-worker";
import {
  __resetWebPushPreviewStoreForTests,
  closeWebPushPreviewSession,
  replaceWebPushPreviewKeys,
} from "@/keys/infrastructure/preview-key-storage";

const NAMESPACE = "https://db.example.com";
const USER = "0d9c5a3f-2f6f-4d0e-8f7a-9b1c2d3e4f5a";
const OTHER_USER = "11111111-1111-4111-8111-111111111111";
const GROUP = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_GROUP = "0b7a6d3e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";
const EVENT_ID = 456;
const KIND = "expense_created";
const GROUP_NAME = "Republica 9";
const RAW_EPOCH_KEY = randomBytes(32);

async function sealFor(epoch: number, eventId = EVENT_ID, groupName = GROUP_NAME): Promise<SealedPushPreview> {
  const key = await deriveWebPushPreviewKey({ epochKeyRaw: RAW_EPOCH_KEY, groupId: GROUP, epoch });
  return sealWebPushPreview({ key, groupId: GROUP, epoch, eventId, kind: KIND, groupName });
}

/** Replaces the account's preview keys with exactly these epochs of GROUP, which also enables its session. */
async function storeKeys(epochs: readonly number[], userId = USER, namespace = NAMESPACE): Promise<void> {
  const keys = await Promise.all(
    epochs.map(async (epoch) => ({
      groupId: GROUP,
      epoch,
      key: await deriveWebPushPreviewKey({ epochKeyRaw: RAW_EPOCH_KEY, groupId: GROUP, epoch }),
    })),
  );
  await replaceWebPushPreviewKeys({ namespace, userId, keys });
}

function binding(overrides: Partial<WebPushPreviewBinding> = {}, sealed?: unknown): WebPushPreviewBinding {
  return {
    namespace: NAMESPACE,
    recipientUserId: USER,
    eventId: EVENT_ID,
    sealed,
    ...overrides,
  };
}

const GENERIC = { kind: "generic" };

beforeEach(async () => {
  __resetWebPushPreviewStoreForTests();
  // The fake database outlives each test, so sign out the accounts these tests write to.
  await Promise.all([USER, OTHER_USER].map((userId) => closeWebPushPreviewSession({ namespace: NAMESPACE, userId })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("openWebPushPreview", () => {
  it("returns the group name for an enabled account with the epoch key", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    expect(await openWebPushPreview(binding({}, sealed))).toEqual({ kind: "group_name", groupName: GROUP_NAME });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns the group name for the lowest event id the wire admits", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7, 1);
    expect(await openWebPushPreview(binding({ eventId: 1 }, sealed))).toEqual({
      kind: "group_name",
      groupName: GROUP_NAME,
    });
  });

  it("stays generic for another recipient on the same device", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({ recipientUserId: OTHER_USER }, sealed))).toEqual(GENERIC);
  });

  it("stays generic for another namespace", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({ namespace: "https://other.example.com" }, sealed))).toEqual(GENERIC);
  });

  it("stays generic after sign-out closes the session", async () => {
    await storeKeys([7]);
    await closeWebPushPreviewSession({ namespace: NAMESPACE, userId: USER });
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({}, sealed))).toEqual(GENERIC);
  });

  it("stays generic when the binding event id differs from the sealed event", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7, EVENT_ID);
    expect(await openWebPushPreview(binding({ eventId: EVENT_ID + 1 }, sealed))).toEqual(GENERIC);
  });

  it("stays generic for a tampered ciphertext", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    const flipped = sealed.ct[0] === "A" ? `B${sealed.ct.slice(1)}` : `A${sealed.ct.slice(1)}`;
    expect(await openWebPushPreview(binding({}, { ...sealed, ct: flipped }))).toEqual(GENERIC);
  });

  it("stays generic for an epoch that a newer epoch replaced", async () => {
    await storeKeys([7]);
    await storeKeys([8]);
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({}, sealed))).toEqual(GENERIC);
  });

  it("stays generic when the sealed group is not the stored group", async () => {
    await storeKeys([7]);
    const otherKey = await deriveWebPushPreviewKey({ epochKeyRaw: RAW_EPOCH_KEY, groupId: OTHER_GROUP, epoch: 7 });
    const sealed = await sealWebPushPreview({
      key: otherKey,
      groupId: OTHER_GROUP,
      epoch: 7,
      eventId: EVENT_ID,
      kind: KIND,
      groupName: GROUP_NAME,
    });
    expect(await openWebPushPreview(binding({}, sealed))).toEqual(GENERIC);
    expect(await openWebPushPreview(binding({}, { ...sealed, groupId: GROUP }))).toEqual(GENERIC);
  });

  it("stays generic when the envelope epoch is rewritten to a stored epoch", async () => {
    await storeKeys([8]);
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({}, { ...sealed, epoch: 8 }))).toEqual(GENERIC);
  });

  it("stays generic when the notification permission is not granted", async () => {
    await storeKeys([7]);
    vi.stubGlobal("Notification", { permission: "denied" });
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({}, sealed))).toEqual(GENERIC);
  });

  it("stays generic for malformed bindings without touching the store", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    const malformed: unknown[] = [
      binding({ namespace: "" }, sealed),
      binding({ namespace: "n".repeat(513) }, sealed),
      binding({ recipientUserId: "" }, sealed),
      binding({ recipientUserId: "u".repeat(65) }, sealed),
      binding({ eventId: 0 }, sealed),
      binding({ eventId: 1.5 }, sealed),
      binding({ eventId: Number.NaN }, sealed),
      { ...binding({}, sealed), eventId: "456" },
      binding({ eventId: 2 ** 53 }, sealed),
      { ...binding({}, sealed), namespace: 7 },
      { ...binding({}, sealed), recipientUserId: null },
      binding({}, undefined),
      null,
    ];
    for (const input of malformed) {
      expect(await openWebPushPreview(input as WebPushPreviewBinding)).toEqual(GENERIC);
    }
  });

  it("stays generic for an oversized sealed payload", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    expect(await openWebPushPreview(binding({}, { ...sealed, padding: "p".repeat(2100) }))).toEqual(GENERIC);
  });

  it("stays generic for a sealed payload that is not a preview envelope", async () => {
    await storeKeys([7]);
    expect(await openWebPushPreview(binding({}, { v: 1, groupId: GROUP }))).toEqual(GENERIC);
  });

  it("stays generic without fetching when IndexedDB is unavailable", async () => {
    await storeKeys([7]);
    const sealed = await sealFor(7);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("indexedDB", undefined);
    __resetWebPushPreviewStoreForTests();
    try {
      expect(await openWebPushPreview(binding({}, sealed))).toEqual(GENERIC);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
