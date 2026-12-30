import { EMPTY_GROUP_STATE, respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, fromPgBytea, utf8 } from "@/shared/kernel/bytes";
import { verifyEpochProof } from "@/keys/infrastructure/epoch-proof";
import { hpkeOpen, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { advancePin } from "../infrastructure/key-pin-storage";
import { loadEpochKeyBytes, saveEpochKey } from "../infrastructure/epoch-key-storage";
import { wipeKeystore } from "../infrastructure/key-database";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import {
  G1,
  G2,
  keyRow,
  makeKeys,
  signedProofRow,
  wireProofRow,
  ME,
  OTHER,
  type Generated,
} from "@/test/keys-test-fixtures";
import { currentEpochKey, loadGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { newGroupKeyring, rotateGroupIfRequired, withCurrentEpoch } from "@/keys/application/rotate-group-key";

function committedRotations(): unknown[] {
  return vi
    .mocked(rpcVoid)
    .mock.calls.filter(([name]) => name === "rotate_group_epoch")
    .map(([, args]) => {
      const rotation = Object(args);
      return {
        groupId: G1,
        epoch: 2,
        creatorId: ME,
        creatorGeneration: 1,
        commitment: rotation.p_commitment,
        signature: rotation.p_signature,
      };
    });
}

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("mints one epoch-1 key wrapped once per member and keeps it only on commit", async () => {
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: ME, generation: 1, keys: mine }),
        keyRow({ userId: OTHER, generation: 1, keys: theirs }),
      ],
    });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [OTHER, ME, OTHER] });

    expect(pending.wraps.map((wrap) => [wrap.recipientId, wrap.epoch])).toEqual([
      [ME, 1],
      [OTHER, 1],
    ]);
    expect(await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).toBeNull();
    const theirWrap = pending.wraps.find((wrap) => wrap.recipientId === OTHER);
    if (!theirWrap) throw new Error("expected a wrap for the member");
    const opened = await hpkeOpen({
      recipientKey: await importDecryptionKey(theirs.encryption.privatePkcs8),
      recipientPublicRaw: theirs.encryption.publicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(G1, 1, OTHER, 1),
      sealed: fromPgBytea(theirWrap.sealed),
    });

    await pending.commit();

    const stored = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, opened)).toBe(true);
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [wireProofRow(pending.proof)] }),
    });
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("signs a new group's epoch-1 proof with the creator's identity key", async () => {
    const mine = await useLocalAccount();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await pending.commit();
    const raw = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 });
    if (!raw) throw new Error("expected the epoch-1 key");

    expect(pending.proof).toMatchObject({ groupId: G1, epoch: 1, creatorId: ME, creatorGeneration: 1 });
    const valid = await verifyEpochProof({ proof: pending.proof, raw, identityPublicRaw: mine.identity.publicRaw });
    expect(valid).toBe(true);
  });

  describe("rotation", () => {
    const FLAGGED_AT = "2026-11-02T00:00:00.000Z";
    let flaggedAt: string | null = FLAGGED_AT;
    let theirRows: unknown[] = [];
    let pending: unknown[] = [];
    let myGeneration = 1;
    let theirMembership = { userId: OTHER, status: "invited", generation: 1 };
    let firstProof: unknown[] = [];
    const proofs = () => [...firstProof, ...committedRotations()];
    let keyringRead = Promise.resolve();

    async function flagGroupFor(
      mine: Generated,
      myStatus: "invited" | "accepted",
      superseded = false,
    ): Promise<Generated> {
      const theirs = await makeKeys();
      const active = superseded ? await makeKeys() : theirs;
      if (superseded)
        await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: theirs.identity.publicRaw });
      flaggedAt = FLAGGED_AT;
      pending = [];
      firstProof = [];
      myGeneration = 1;
      theirMembership = { userId: OTHER, status: "invited", generation: superseded ? 2 : 1 };
      theirRows = [
        keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded }),
        ...(superseded ? [keyRow({ userId: OTHER, generation: 2, keys: active })] : []),
      ];
      respondWith({
        get_my_keyring_state: async () => {
          const snapshot = {
            groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: flaggedAt }],
            wraps: [],
            pending: [],
            epochs: proofs(),
          };
          await keyringRead;
          return snapshot;
        },
        get_group_keyring_state: () => ({
          currentEpoch: 1,
          rotationRequiredAt: flaggedAt,
          members: [{ userId: ME, status: myStatus, generation: myGeneration }, theirMembership],
          pending,
          myWraps: [],
          epochs: proofs(),
        }),
        get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine }), ...theirRows],
      });
      await loadGroupKeys();
      return theirs;
    }

    it("names the member a rotation waits on, joins a repeated attempt, and clears once the group rotates", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const registered = theirRows;
      theirRows = [];

      const attempt = rotateGroupIfRequired(G1);
      expect(rotateGroupIfRequired(G1)).toBe(attempt);
      await expect(attempt).rejects.toMatchObject({ code: "recipient_has_no_keys" });
      expect(useKeyStore.getState().rotationBlockers).toEqual({
        [G1]: { code: "recipient_has_no_keys", memberId: OTHER },
      });

      theirRows = registered;
      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([]);
    });

    it("records a committed rotation and keeps the other groups' epochs", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      useKeyStore.getState().setGroupEpochs({ [G1]: 1, [G2]: 7 });

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);
      expect(useKeyStore.getState().groupEpochs).toEqual({ [G1]: 2, [G2]: 7 });
    });

    it("keeps a changed security code as the blocker until a keyring snapshot clears the flag", async () => {
      const theirs = await flagGroupFor(await useLocalAccount(), "accepted");
      await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: theirs.identity.publicRaw });
      theirRows = [keyRow({ userId: OTHER, generation: 1, keys: await makeKeys() })];

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "identity_changed" });
      await loadGroupKeys();
      expect(useKeyStore.getState().rotationBlockers).toEqual({ [G1]: { code: "identity_changed", memberId: OTHER } });

      flaggedAt = null;
      await loadGroupKeys();
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([]);
    });

    it("keeps memberless refusals as blockers only while this account's group is flagged", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("recipient_has_no_keys"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "recipient_has_no_keys" });
      expect(useKeyStore.getState().rotationBlockers[G1]).toEqual({ code: "recipient_has_no_keys", memberId: null });

      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("identity_changed"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "identity_changed" });
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("network"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "network" });
      expect(useKeyStore.getState().rotationBlockers[G1]).toEqual({ code: "identity_changed", memberId: null });

      useKeyStore.getState().setRotationBlocker(G1, null);
      vi.mocked(rpcVoid).mockImplementationOnce(async () => {
        startNewSession();
        throw new RequestError("identity_changed");
      });
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "identity_changed" });
      useKeyStore.getState().setRotationRequiredGroupIds([]);
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("identity_changed"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "identity_changed" });
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
    });

    it("does not rotate past a member who replaced their keys after the group state was read", async () => {
      const theirs = await flagGroupFor(await useLocalAccount(), "accepted");
      theirRows = [
        keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: await makeKeys() }),
      ];

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "incomplete_wraps" });

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("says this device's own keys are stale instead of rotating with them", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      myGeneration = 2;

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "stale_account_key" });

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("never rotates from a locked device while another member can still give it the history", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      theirMembership = { userId: OTHER, status: "accepted", generation: 1 };

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "group_locked" });

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("lets no slow keyring read put back the flag or the epoch a rotation replaced", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const slowRead = Promise.withResolvers<void>();
      keyringRead = slowRead.promise;
      const staleSync = loadGroupKeys();
      keyringRead = Promise.resolve();

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);
      slowRead.resolve();
      await staleSync;

      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([]);
      await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 2, key: expect.anything() });
    });

    it("moves a flagged group to a new epoch wrapped for everyone still in it", async () => {
      const mine = await useLocalAccount();
      await flagGroupFor(mine, "accepted");
      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([G1]);

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      expect(rpcVoid).toHaveBeenCalledWith("rotate_group_epoch", {
        p_group_id: G1,
        p_expected_epoch: 1,
        p_wraps: [
          expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 }),
          expect.objectContaining({ epoch: 2, recipientId: OTHER, recipientGeneration: 1 }),
        ],
        p_commitment: expect.stringMatching(/^\\x[0-9a-f]{64}$/),
        p_signature: expect.stringMatching(/^\\x[0-9a-f]{128}$/),
        p_creator_generation: 1,
      });
      const rotateCall = vi.mocked(rpcVoid).mock.calls.find(([name]) => name === "rotate_group_epoch");
      if (!rotateCall) throw new Error("expected a rotation call");
      const rotation = rotateCall[1];
      if (
        !("p_commitment" in rotation) ||
        !("p_signature" in rotation) ||
        typeof rotation.p_commitment !== "string" ||
        typeof rotation.p_signature !== "string"
      ) {
        throw new Error("expected a committed rotation");
      }
      const rotated = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 2 });
      if (!rotated) throw new Error("expected the rotated key");
      const proof = {
        groupId: G1,
        epoch: 2,
        creatorId: ME,
        creatorGeneration: 1,
        commitment: fromPgBytea(rotation.p_commitment),
        signature: fromPgBytea(rotation.p_signature),
      };
      expect(await verifyEpochProof({ proof, raw: rotated, identityPublicRaw: mine.identity.publicRaw })).toBe(true);
      await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 2, key: expect.anything() });
      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([]);
    });

    it("rotates once and wraps a member's replaced key that has no endorsement", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted", true);

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      expect(rpcVoid).toHaveBeenCalledTimes(1);
      expect(rpcVoid).toHaveBeenCalledWith(
        "rotate_group_epoch",
        expect.objectContaining({
          p_wraps: [
            expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 }),
            expect.objectContaining({ epoch: 2, recipientId: OTHER, recipientGeneration: 2 }),
          ],
        }),
      );
    });

    async function awaitFirstEpoch(mine: Generated): Promise<void> {
      await flagGroupFor(mine, "accepted", true);
      const raw = utf8("0123456789abcdef0123456789abcdef");
      await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
      firstProof = [await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw })];
      pending = [{ groupId: G1, userId: OTHER, generation: 2 }];
    }

    it("gives a pending member every earlier epoch before wrapping the new one", async () => {
      await awaitFirstEpoch(await useLocalAccount());

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      expect(vi.mocked(rpcVoid).mock.calls.map(([name]) => name)).toEqual(["fulfill_reshare", "rotate_group_epoch"]);
      expect(rpcVoid).toHaveBeenNthCalledWith(
        1,
        "fulfill_reshare",
        expect.objectContaining({
          p_user_id: OTHER,
          p_generation: 2,
          p_wraps: [expect.objectContaining({ epoch: 1, recipientGeneration: 2 })],
        }),
      );
    });

    it("does not rotate past a pending member it could not give the earlier epochs", async () => {
      await awaitFirstEpoch(await useLocalAccount());
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("network"));

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "network" });

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("leaves the rotation to a member when this account is only invited", async () => {
      await flagGroupFor(await useLocalAccount(), "invited");

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(false);

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("keeps no key of its own when another member rotated first", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("stale_epoch"));
      vi.mocked(rpc).mockClear();

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(false);

      expect(rpc).toHaveBeenCalledWith("get_my_keyring_state", {}, expect.any(Function));
      await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 2 })).resolves.toBeNull();
      await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    });

    it("reads the members again when someone joined between the read and the rotation", async () => {
      const mine = await useLocalAccount();
      await flagGroupFor(mine, "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("incomplete_wraps"));
      vi.mocked(rpc).mockClear();

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      const stateReads = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "get_group_keyring_state");
      expect(stateReads).toHaveLength(2);
      // Only the last attempt was committed; the refused one must not be served as the proof.
      respondWith({
        get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
        get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: committedRotations().slice(-1) }),
      });
      await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 2, key: expect.anything() });
    });

    it("writes once more after rotating a group the server refused to write into", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const write = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new RequestError("epoch_rotation_required"))
        .mockResolvedValueOnce("written");

      await expect(withCurrentEpoch(G1, write)).resolves.toBe("written");

      expect(write).toHaveBeenCalledTimes(2);
      expect(rpcVoid).toHaveBeenCalledWith("rotate_group_epoch", expect.objectContaining({ p_expected_epoch: 1 }));
    });

    it("passes any other refusal through without writing again", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const write = vi.fn<() => Promise<string>>().mockRejectedValue(new RequestError("stale_version"));

      await expect(withCurrentEpoch(G1, write)).rejects.toMatchObject({ code: "stale_version" });

      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps a late epoch load and a late group key commit out of the next account", async () => {
    const mine = await useLocalAccount();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await saveEpochKey({ ownerId: ME, groupId: G2, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });

    const lateLoad = epochKey(G2, 1);
    startNewSession();
    await expect(lateLoad).resolves.toBeNull();
    await pending.commit();

    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toBeNull();
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    await wipeKeystore(ME);
    await expect(epochKey(G2, 1)).resolves.toBeNull();
  });
});
