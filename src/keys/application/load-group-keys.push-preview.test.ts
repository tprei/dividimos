import { EMPTY_GROUP_STATE, respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { utf8 } from "@/shared/kernel/bytes";
import { saveEpochKey } from "../infrastructure/epoch-key-storage";
import { grantWebPushPreviewConsent, hasWebPushPreviewConsent } from "@/keys/infrastructure/preview-consent";
import { readWebPushPreviewOpening, readWebPushPreviewSession } from "@/keys/infrastructure/preview-key-storage";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { rpc } from "@/shared/backend/rpc";
import { G1, keyRow, makeKeys, ME, signedProofRow, type Generated } from "@/test/keys-test-fixtures";
import { publishWebPushPreviewKeys, withdrawWebPushPreview } from "./push-preview-keys";
import { epochKey, pushPreviewEpochKey } from "./epoch-keys";
import { newGroupKeyring } from "./rotate-group-key";

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("derives the push preview key when the held epoch is verified, without another read", async () => {
    const mine = await useLocalAccount();
    const raw = utf8("0123456789abcdef0123456789abcdef");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);
    vi.mocked(rpc).mockClear();
    const key = pushPreviewEpochKey(G1, 1);
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key?.extractable).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("caches the push preview key of an epoch this device commits", async () => {
    const mine = await useLocalAccount();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await pending.commit();

    vi.mocked(rpc).mockClear();
    expect(pushPreviewEpochKey(G1, 1)).toBeInstanceOf(CryptoKey);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns no push preview key for a held epoch that was never verified", async () => {
    await useLocalAccount();
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });
    vi.mocked(rpc).mockClear();

    expect(pushPreviewEpochKey(G1, 1)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a push preview key when the proof is signed by another identity", async () => {
    const mine = await useLocalAccount();
    const raw = utf8("0123456789abcdef0123456789abcdef");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const forged = await signedProofRow(await makeKeys(), { groupId: G1, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [forged] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeNull();
    vi.mocked(rpc).mockClear();
    expect(pushPreviewEpochKey(G1, 1)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns no push preview key without an unlocked keystore owner", async () => {
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });
    vi.mocked(rpc).mockClear();

    expect(pushPreviewEpochKey(G1, 1)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  async function commitG1PreviewEpoch(mine: Generated): Promise<void> {
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await pending.commit();
  }

  it("keeps the current epoch's push preview key in this browser only while the account opted in", async () => {
    const mine = await useLocalAccount();
    await commitG1PreviewEpoch(mine);
    const namespace = getSupabaseStorageNamespace();
    const opening = { namespace, userId: ME, groupId: G1, epoch: 1 };
    vi.stubGlobal("Notification", { permission: "granted" });
    try {
      await publishWebPushPreviewKeys();
      expect(await readWebPushPreviewSession({ namespace, userId: ME })).toBeNull();

      grantWebPushPreviewConsent(ME);
      await publishWebPushPreviewKeys();
      expect(await readWebPushPreviewSession({ namespace, userId: ME })).toEqual({
        namespace,
        userId: ME,
        enabled: true,
      });
      expect((await readWebPushPreviewOpening(opening)).key).toBeInstanceOf(CryptoKey);

      await withdrawWebPushPreview(ME);
      expect(hasWebPushPreviewConsent(ME)).toBe(false);
      expect(await readWebPushPreviewSession({ namespace, userId: ME })).toBeNull();
      expect((await readWebPushPreviewOpening(opening)).key).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("withdraws the browser's preview keys once notifications stop being granted", async () => {
    const mine = await useLocalAccount();
    await commitG1PreviewEpoch(mine);
    const namespace = getSupabaseStorageNamespace();
    grantWebPushPreviewConsent(ME);
    try {
      vi.stubGlobal("Notification", { permission: "granted" });
      await publishWebPushPreviewKeys();
      expect(await readWebPushPreviewSession({ namespace, userId: ME })).not.toBeNull();

      vi.stubGlobal("Notification", { permission: "denied" });
      await publishWebPushPreviewKeys();
      expect(hasWebPushPreviewConsent(ME)).toBe(false);
      expect(await readWebPushPreviewSession({ namespace, userId: ME })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
