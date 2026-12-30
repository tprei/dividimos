import { EMPTY_GROUP_STATE, respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, utf8 } from "@/shared/kernel/bytes";
import { sealInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { advancePin } from "@/keys/infrastructure/key-pin-storage";
import { loadEpochKeyBytes, saveEpochKey } from "@/keys/infrastructure/epoch-key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { G1, G2, keyRow, makeKeys, ME, OTHER, signedProofRow, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { loadGroupKeys } from "./load-group-keys";
import { adoptInviteKeyring, inviteeWraps, inviteLinkKeyring } from "./share-group-key";

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("re-syncs keyrings once and refuses an invite when the group epoch is not visible", async () => {
    await useLocalAccount();
    respondWith({ get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }) });
    await loadGroupKeys();
    vi.mocked(rpc).mockClear();

    await expect(inviteeWraps({ groupId: G1, inviteeId: OTHER })).rejects.toMatchObject({
      code: "keyring_required",
    });
    expect(vi.mocked(rpc).mock.calls.map((call) => call[0])).toEqual(["get_my_keyring_state"]);
  });

  it("wraps every held epoch for an invitee who replaced their keys and refuses one without keys", async () => {
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: epoch2 });
    const proofs = [
      await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 }),
      await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: epoch2 }),
    ];
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: proofs,
      }),
    });
    await loadGroupKeys();

    respondWith({ get_account_keys: () => [] });
    await expect(inviteeWraps({ groupId: G1, inviteeId: OTHER })).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });

    respondWith({
      get_account_keys: () => [
        keyRow({ userId: ME, generation: 1, keys: mine }),
        keyRow({ userId: OTHER, generation: 3, keys: theirs }),
      ],
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: proofs }),
    });
    const replaced = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: replaced.identity.publicRaw });
    const wraps = await inviteeWraps({ groupId: G1, inviteeId: OTHER });
    expect(wraps.map((wrap) => [wrap.epoch, wrap.recipientId, wrap.recipientGeneration])).toEqual([
      [1, OTHER, 3],
      [2, OTHER, 3],
    ]);
  });

  it("seals every held epoch into a link keyring a joiner can adopt", async () => {
    const mine = await useLocalAccount();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: epoch2 });
    const proofs = [
      await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 }),
      await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: epoch2 }),
    ];
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: proofs,
      }),
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: proofs }),
    });
    await loadGroupKeys();

    const link = await inviteLinkKeyring(G1);

    await wipeKeystore(ME);
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8, VENDOR_SEED),
    });
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: proofs }),
    });
    await adoptInviteKeyring({ groupId: G1, currentEpoch: 2, linkKey: link.linkKey, sealed: link.sealed });

    const stored = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 2 });
    expect(stored !== null && equalBytes(stored, epoch2)).toBe(true);
    expect(rpcVoid).toHaveBeenCalledWith("upload_self_wraps", {
      p_group_id: G1,
      p_wraps: [
        expect.objectContaining({ epoch: 1, recipientId: ME, recipientGeneration: 1 }),
        expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 }),
      ],
    });
  });

  it("adopts and uploads only the link epochs whose proofs verify", async () => {
    const mine = await useLocalAccount();
    const key = utf8("0123456789abcdef0123456789abcdef");
    const laterKey = new Uint8Array(32).fill(2);
    const link = await sealInviteKeyring(G1, [
      { epoch: 1, key },
      { epoch: 2, key: laterKey },
    ]);
    const forged = await signedProofRow(await makeKeys(), { groupId: G1, epoch: 1, creatorId: ME, raw: key });
    const valid = await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: laterKey });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [forged, valid] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await adoptInviteKeyring({ groupId: G1, currentEpoch: 2, ...link });
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 2 })).resolves.toEqual(laterKey);
    expect(rpcVoid).toHaveBeenCalledWith("upload_self_wraps", {
      p_group_id: G1,
      p_wraps: [expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 })],
    });
  });

  it("marks the held account superseded when the directory refuses this account's own wraps as stale", async () => {
    useKeyStore.getState().setUserId(ME);
    const mine = await useLocalAccount();
    const key = utf8("0123456789abcdef0123456789abcdef");
    const link = await sealInviteKeyring(G1, [{ epoch: 1, key }]);
    const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: key });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });
    vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("stale_account_key"));

    await expect(adoptInviteKeyring({ groupId: G1, currentEpoch: 1, ...link })).rejects.toMatchObject({
      code: "stale_account_key",
    });
    expect(useKeyStore.getState().account).toBeNull();
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    await expect(loadAccount(ME)).resolves.toBeNull();
  });

  it("does not adopt an epoch with a valid proof for a different group", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    const link = await sealInviteKeyring(G1, [{ epoch: 1, key: raw }]);
    const proof = await signedProofRow(mine, { groupId: G2, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await adoptInviteKeyring({ groupId: G1, currentEpoch: 1, ...link });

    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toBeNull();
    expect(rpcVoid).not.toHaveBeenCalled();
  });

  it("refuses a link keyring that does not cover the group's epochs, and never replaces a held key", async () => {
    await useLocalAccount();
    const held = utf8("0123456789abcdef0123456789abcdef");
    const sealedOne = await sealInviteKeyring(G1, [{ epoch: 1, key: utf8("ffffffffffffffffffffffffffffffff") }]);
    respondWith({});

    await expect(
      adoptInviteKeyring({ groupId: G1, currentEpoch: 2, linkKey: sealedOne.linkKey, sealed: sealedOne.sealed }),
    ).rejects.toMatchObject({ code: "stale_epoch" });
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toBeNull();

    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: held });
    await adoptInviteKeyring({ groupId: G1, currentEpoch: 1, linkKey: sealedOne.linkKey, sealed: sealedOne.sealed });

    const stored = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, held)).toBe(true);
    expect(rpcVoid).not.toHaveBeenCalled();
  });

  it("syncs before refusing a link with no visible epoch and distinguishes a locked keyring", async () => {
    await useLocalAccount();
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G2, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
    });

    await expect(inviteLinkKeyring(G1)).rejects.toMatchObject({ code: "keyring_required" });
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_my_keyring_state"]);
    await expect(inviteLinkKeyring(G2)).rejects.toMatchObject({ code: "group_locked" });
  });
});
