import { type DecodeFn, EMPTY_GROUP_STATE, respondWith, resetKeysTest, useLocalAccount } from "./keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, fromPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { hpkeOpen, importDecryptionKey } from "@/lib/e2ee/hpke";
import { importSigningKey, sign } from "@/lib/e2ee/identity";
import { advancePin, getPin, saveEpochKey } from "@/lib/e2ee/keystore";
import { endorsementMessage, KEYRING_WRAP_INFO, keyringWrapAad } from "@/lib/e2ee/labels";
import { advanceAuthGeneration, rpc, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { reshareKey, useKeyStore } from "@/stores/key-store";
import { G1, keyRow, makeKeys, ME, OTHER, signedProofRow, type Generated } from "./keys-test-fixtures";
import {
  approvedIdentityOf,
  refreshKeyringIdentities,
  releaseReshare,
  requestKeyringSync,
  syncKeyrings,
  type WrapInput,
} from "./keyring";

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("releaseReshare pins the target and sends exactly one wrap per epoch", async () => {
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
        pending: [{ groupId: G1, userId: OTHER, generation: 2 }],
        epochs: proofs,
      }),
    });
    await syncKeyrings();
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 2, keys: theirs }),
        keyRow({ userId: ME, generation: 1, keys: mine }),
      ],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: proofs }),
    });

    await releaseReshare({ groupId: G1, userId: OTHER, generation: 2, approvedIdentity: theirs.identity.publicRaw });

    expect(rpcVoid).toHaveBeenCalledTimes(1);
    expect(rpcVoid).toHaveBeenCalledWith(
      "fulfill_reshare",
      {
        p_group_id: G1,
        p_user_id: OTHER,
        p_generation: 2,
        p_wraps: expect.any(Array),
      },
    );
    const call = vi.mocked(rpcVoid).mock.calls[0]!;
    // Mock generics collapse to their constraint; the call shape is fixed here.
    const fulfillArgs = call[1] as { p_wraps: WrapInput[] };
    const wraps = fulfillArgs.p_wraps;
    expect(wraps).toHaveLength(2);
    expect(wraps.map((wrap) => wrap.epoch)).toEqual([1, 2]);
    const decryptionKey = await importDecryptionKey(theirs.encryption.privatePkcs8);
    for (const wrap of wraps) {
      expect(wrap.recipientId).toBe(OTHER);
      expect(wrap.recipientGeneration).toBe(2);
      const opened = await hpkeOpen({
        recipientKey: decryptionKey,
        recipientPublicRaw: theirs.encryption.publicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(G1, wrap.epoch, OTHER, 2),
        sealed: fromPgBytea(wrap.sealed),
      });
      const expected = wrap.epoch === 1 ? epoch1 : epoch2;
      expect(equalBytes(opened, expected)).toBe(true);
    }
    const pin = await getPin(ME, OTHER);
    expect(pin?.generation).toBe(2);
    expect(equalBytes(pin!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
  });

  describe("releaseReshare outcomes", () => {
    const target = { groupId: G1, userId: OTHER, generation: 2 };
    const key = reshareKey(target);
    let theirs: Generated;
    let mine: Generated;
    const input = () => ({ ...target, approvedIdentity: theirs.identity.publicRaw });

    beforeEach(async () => {
      mine = await useLocalAccount();
      theirs = await makeKeys();
      const raw = utf8("0123456789abcdef0123456789abcdef");
      await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
      const keyring = {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw })],
      };
      respondWith({
        get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
        get_my_keyring_state: () => keyring,
      });
      await syncKeyrings();
      respondWith({
        get_account_keys: () => [
          keyRow({ userId: OTHER, generation: 2, keys: theirs }),
          keyRow({ userId: ME, generation: 1, keys: mine }),
        ],
        get_my_keyring_state: () => keyring,
      });
    });

    it("concurrent releases of one tuple send one fulfill_reshare", async () => {
      await Promise.all([releaseReshare(input()), releaseReshare(input())]);

      expect(rpcVoid).toHaveBeenCalledTimes(1);
    });

    it("a rotation between the read and the write rebuilds the wraps for every epoch once", async () => {
      const epoch1 = utf8("0123456789abcdef0123456789abcdef");
      const epoch2 = utf8("fedcba9876543210fedcba9876543210");
      await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: epoch2 });
      const epochs = [
        await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 }),
        await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: epoch2 }),
      ];
      respondWith({
        get_account_keys: () => [
          keyRow({ userId: OTHER, generation: 2, keys: theirs }),
          keyRow({ userId: ME, generation: 1, keys: mine }),
        ],
        get_my_keyring_state: () => ({
          groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
          wraps: [],
          pending: [],
          epochs,
        }),
      });
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("incomplete_wraps"));

      await releaseReshare(input());

      expect(rpcVoid).toHaveBeenCalledTimes(2);
      expect(vi.mocked(rpcVoid).mock.calls[1]?.[1]).toMatchObject({ p_wraps: [{ epoch: 1 }, { epoch: 2 }] });
      expect(Object.values(useKeyStore.getState().reshareActions)).toEqual(["done"]);
    });

    it("an obsolete request closes without pinning and refreshes the keyring", async () => {
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("request_obsolete"));

      vi.mocked(rpc).mockClear();
      await releaseReshare(input());

      expect(useKeyStore.getState().reshareActions).toEqual({});
      expect(await getPin(ME, OTHER)).toBeNull();
      expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toContain("get_my_keyring_state");
    });

    it("a failed release stays retryable and a retry pins the new generation", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("unknown"));

      await releaseReshare(input());
      expect(Object.values(useKeyStore.getState().reshareActions)).toEqual(["error"]);

      await releaseReshare(input());
      expect(Object.values(useKeyStore.getState().reshareActions)).toEqual(["done"]);
      expect((await getPin(ME, OTHER))?.generation).toBe(2);
      await syncKeyrings();
      expect(useKeyStore.getState().reshareActions).toEqual({});
      logged.mockRestore();
    });

    it("a sign-out during the release writes no pin and skips the refresh", async () => {
      vi.mocked(rpcVoid).mockImplementationOnce(async () => {
        advanceAuthGeneration();
      });

      await releaseReshare(input());

      expect(useKeyStore.getState().reshareActions).toEqual({});
      expect(await getPin(ME, OTHER)).toBeNull();
      expect(rpc).not.toHaveBeenLastCalledWith("get_my_keyring_state", {}, expect.any(Function));
    });

    it("does not flag first contact as changed and releases using the rendered identity", async () => {
      useKeyStore.getState().setPendingReshares({ [G1]: [target] });
      const views = await refreshKeyringIdentities([OTHER]);

      expect(views.get(OTHER)).toEqual({ trusted: null, newerUntrusted: null });
      expect(useKeyStore.getState().changedIdentities[OTHER]).toBeUndefined();
      expect(await getPin(ME, OTHER)).toBeNull();
      const approvedIdentity = approvedIdentityOf(key);
      expect(approvedIdentity).toEqual(theirs.identity.publicRaw);

      await releaseReshare({ ...target, approvedIdentity });

      expect(rpcVoid).toHaveBeenCalledOnce();
      expect(useKeyStore.getState().reshareActions[key]).toBe("done");
      expect(await getPin(ME, OTHER)).toEqual({ generation: target.generation, identityPublicRaw: approvedIdentity });
    });

    it("refuses an identity swapped after render, even after another surface refreshes", async () => {
      await refreshKeyringIdentities([OTHER]);
      respondWith({ get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [target],
        epochs: [],
      }) });
      await syncKeyrings();
      expect(approvedIdentityOf(key)).toEqual(theirs.identity.publicRaw);
      const substitute = await makeKeys();
      respondWith({ get_account_keys: () => [keyRow({ ...target, keys: substitute })] });
      await refreshKeyringIdentities([OTHER]);
      await releaseReshare({ ...target, approvedIdentity: approvedIdentityOf(key) });

      expect(rpcVoid).not.toHaveBeenCalled();
      expect(await getPin(ME, OTHER)).toBeNull();
      expect(useKeyStore.getState().reshareActions[key]).toBe("error");
    });

    it("treats requests behind the current pin as obsolete", async () => {
      const identityPublicRaw = theirs.identity.publicRaw;
      await advancePin(ME, { userId: OTHER, generation: 5, identityPublicRaw });

      vi.mocked(rpc).mockClear();
      await releaseReshare({ ...input(), generation: 3 });

      expect(rpcVoid).not.toHaveBeenCalled();
      expect(await getPin(ME, OTHER)).toEqual({ generation: 5, identityPublicRaw });
      expect(useKeyStore.getState().reshareActions).toEqual({});
      expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toContain("get_my_keyring_state");
    });

    it.each(["release", "concurrent refresh"] as const)("uses the endorsed recipient during %s", async (mode) => {
      const first = await makeKeys();
      const next = await makeKeys();
      const gen = { userId: OTHER, generation: 1 };
      await advancePin(ME, { ...gen, identityPublicRaw: first.identity.publicRaw });
      const endorsement = await sign(
        await importSigningKey(first.identity.privatePkcs8),
        endorsementMessage(OTHER, 2, theirs.identity.publicRaw, theirs.encryption.publicRaw),
      );
      const rows = [
        keyRow({ ...gen, keys: first, superseded: true }),
        keyRow({ ...target, keys: theirs, endorsement, superseded: true }),
        keyRow({ ...target, generation: 3, keys: next }),
      ];
      respondWith({
        get_account_keys: () => rows,
        get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
      });
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      if (mode === "concurrent refresh") {
        const nextEndorsement = await sign(
          await importSigningKey(theirs.identity.privatePkcs8),
          endorsementMessage(OTHER, 3, next.identity.publicRaw, next.encryption.publicRaw),
        );
        vi.mocked(rpcVoid).mockImplementationOnce(async () => {
          respondWith({ get_account_keys: () => [
            ...rows.slice(0, 2),
            keyRow({ ...target, generation: 3, keys: next, endorsement: nextEndorsement }),
          ] });
          await refreshKeyringIdentities([OTHER]);
        });
      }
      await releaseReshare({ ...target, approvedIdentity: next.identity.publicRaw });

      expect(rpcVoid).toHaveBeenCalledOnce();
      const advanced = mode === "concurrent refresh";
      expect(await getPin(ME, OTHER)).toEqual({
        generation: advanced ? 3 : 2,
        identityPublicRaw: (advanced ? next : theirs).identity.publicRaw,
      });
      expect(useKeyStore.getState().reshareActions[key]).toBe(advanced ? "error" : "done");
      logged.mockRestore();
    });

    it("queues a release refresh behind an in-flight keyring broadcast sync", async () => {
      const read = Promise.withResolvers<void>();
      let reads = 0;
      vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
        if (name === "get_my_keyring_state" && ++reads === 1) await read.promise;
        const decoded = decode(name === "get_my_keyring_state"
          ? { groups: [], wraps: [], pending: [], epochs: [] }
          : [keyRow({ ...target, keys: theirs })]);
        if (!decoded.ok) throw new LedgerError("invalid_wire");
        return decoded.value;
      });

      const broadcast = requestKeyringSync();
      const release = releaseReshare(input());
      await vi.waitFor(() => expect(useKeyStore.getState().reshareActions[key]).toBe("done"));
      expect(reads).toBe(1);
      read.resolve();
      await Promise.all([broadcast, release]);
      expect(reads).toBe(2);
    });

    it("does not restore a released request from an older sync", async () => {
      const read = Promise.withResolvers<void>();
      vi.mocked(rpc).mockImplementationOnce(async () => {
        await read.promise;
        return { groups: [], wraps: [], pending: [target], epochs: [] };
      });

      const staleSync = syncKeyrings();
      await releaseReshare(input());
      await syncKeyrings();
      expect(useKeyStore.getState().reshareActions).toEqual({});

      read.resolve();
      await staleSync;
      expect(useKeyStore.getState().pendingReshares).toEqual({});
    });
  });

  it("refreshKeyringIdentities clears the changed flag only when endorsed", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    const rows = (endorsement?: Uint8Array) => [
      keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
      keyRow({ userId: OTHER, generation: 2, keys: gen2, endorsement }),
    ];
    respondWith({ get_account_keys: () => rows() });
    await refreshKeyringIdentities([OTHER]);
    expect(useKeyStore.getState().changedIdentities[OTHER]).toEqual({ generation: 2, endorsed: false });

    const signed = await sign(
      await importSigningKey(gen1.identity.privatePkcs8),
      endorsementMessage(OTHER, 2, gen2.identity.publicRaw, gen2.encryption.publicRaw),
    );
    respondWith({ get_account_keys: () => rows(signed) });
    await refreshKeyringIdentities([OTHER]);
    expect(useKeyStore.getState().changedIdentities[OTHER]).toBeUndefined();
    expect((await getPin(ME, OTHER))?.generation).toBe(2);
  });
});
