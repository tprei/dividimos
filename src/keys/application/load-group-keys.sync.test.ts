import {
  type DecodeFn,
  EMPTY_GROUP_STATE,
  respondWith,
  resetKeysTest,
  useLocalAccount,
} from "@/test/keys-test-support";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { hpkeOpen, hpkeSeal, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { advancePin, getVerificationPin } from "../infrastructure/key-pin-storage";
import { loadEpochKeyBytes, saveEpochKey } from "../infrastructure/epoch-key-storage";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { G1, G2, G3, keyRow, makeKeys, ME, OTHER, signedProofRow, wireProofRow } from "@/test/keys-test-fixtures";
import { currentEpochKey, requestGroupKeys, loadGroupKeys } from "./load-group-keys";
import { epochKey } from "./epoch-keys";
import { inviteeWraps, inviteLinkKeyring } from "./share-group-key";
import { newGroupKeyring } from "./rotate-group-key";
import { startNewSession } from "@/shared/backend/session";

describe("keys", () => {
  beforeEach(resetKeysTest);
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stores good wraps, skips a corrupt one, and computes locked groups", async () => {
    const mine = await useLocalAccount();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const goodWrap = toPgBytea(
      await hpkeSeal({
        recipientPublicRaw: mine.encryption.publicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(G1, 1, ME, 1),
        plaintext: epoch1,
      }),
    );
    const own = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [
          { groupId: G1, currentEpoch: 1, rotationRequiredAt: null },
          { groupId: G2, currentEpoch: 1, rotationRequiredAt: null },
        ],
        wraps: [
          { groupId: G1, epoch: 1, sealed: goodWrap },
          { groupId: G2, epoch: 1, sealed: "\\x0011" },
        ],
        pending: [{ groupId: G2, userId: OTHER, generation: 3 }],
        epochs: [own],
      }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await loadGroupKeys();

    expect(rpc).toHaveBeenCalledWith("get_my_keyring_state", {}, expect.any(Function));
    const stored = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, epoch1)).toBe(true);
    const state = useKeyStore.getState();
    expect(state.lockedGroupIds).toEqual([G2]);
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G2)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("stores a wrap whose proof verifies and refuses one without a proof or a stranger signed", async () => {
    const mine = await useLocalAccount();
    const key = utf8("0123456789abcdef0123456789abcdef");
    const wraps = await Promise.all(
      [G1, G2, G3].map(async (groupId) => ({
        groupId,
        epoch: 1,
        sealed: toPgBytea(
          await hpkeSeal({
            recipientPublicRaw: mine.encryption.publicRaw,
            info: utf8(KEYRING_WRAP_INFO),
            aad: keyringWrapAad(groupId, 1, ME, 1),
            plaintext: key,
          }),
        ),
      })),
    );
    const own = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: key });
    const forged = await signedProofRow(await makeKeys(), { groupId: G2, epoch: 1, creatorId: ME, raw: key });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [G1, G2, G3].map((groupId) => ({ groupId, currentEpoch: 1, rotationRequiredAt: null })),
        wraps,
        pending: [],
        epochs: [own, forged],
      }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await loadGroupKeys();

    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toEqual(key);
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G2, epoch: 1 })).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G3, epoch: 1 })).resolves.toBeNull();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G2, G3]);
  });

  it("defers only the groups whose creator lookup is rate limited, then applies them once the window ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    const unpinned = { userId: "77777777-7777-4777-8777-777777777777", keys: await makeKeys() };
    const key = utf8("0123456789abcdef0123456789abcdef");
    const sealedFor = async (groupId: string) =>
      toPgBytea(
        await hpkeSeal({
          recipientPublicRaw: mine.encryption.publicRaw,
          info: utf8(KEYRING_WRAP_INFO),
          aad: keyringWrapAad(groupId, 1, ME, 1),
          plaintext: key,
        }),
      );
    const epochs = [
      await signedProofRow(theirs, { groupId: G1, epoch: 1, creatorId: OTHER, raw: key }),
      await signedProofRow(theirs, { groupId: G2, epoch: 1, creatorId: OTHER, raw: key }),
      await signedProofRow(unpinned.keys, { groupId: G3, epoch: 1, creatorId: unpinned.userId, raw: key }),
    ];
    let wraps = [
      { groupId: G1, epoch: 1, sealed: await sealedFor(G1) },
      { groupId: G2, epoch: 1, sealed: await sealedFor(G2) },
    ];
    let directoryLimited = false;
    respondWith({
      get_my_keyring_state: () => ({
        groups: [G1, G2, G3].map((groupId) => ({ groupId, currentEpoch: 1, rotationRequiredAt: null })),
        wraps,
        pending: [],
        epochs,
      }),
      get_account_keys: () => {
        if (directoryLimited) throw new RequestError("keys_rate_limited");
        return [{ userId: OTHER, keys: theirs }, unpinned].map((person) => keyRow({ ...person, generation: 1 }));
      },
    });

    await loadGroupKeys();

    expect(useKeyStore.getState().lockedGroupIds).toEqual([G3]);
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G2)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G3)).rejects.toMatchObject({ code: "group_locked" });

    directoryLimited = true;
    await loadGroupKeys();

    expect(useKeyStore.getState().lockedGroupIds).toEqual([G3]);
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G2)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G3)).rejects.toMatchObject({ code: "keys_rate_limited" });

    directoryLimited = false;
    wraps = [...wraps, { groupId: G3, epoch: 1, sealed: await sealedFor(G3) }];
    vi.mocked(rpc).mockClear();
    await loadGroupKeys();

    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_account_keys")).toEqual([]);
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G3]);

    vi.setSystemTime(Date.now() + 60_000);
    await loadGroupKeys();

    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
    await expect(currentEpochKey(G3)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("fails the whole sync when the directory response is malformed", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    const key = utf8("0123456789abcdef0123456789abcdef");
    const epochs = [await signedProofRow(theirs, { groupId: G2, epoch: 1, creatorId: OTHER, raw: key })];
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G2, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs,
      }),
      get_account_keys: () => {
        throw new RequestError("invalid_wire");
      },
    });

    await expect(loadGroupKeys()).rejects.toMatchObject({ code: "invalid_wire" });
  });

  it("stops asking the directory after the first rate-limited lookup", async () => {
    await useLocalAccount();
    const epochs = Array.from({ length: 101 }, (_, index) => ({
      groupId: G1,
      epoch: 1,
      creatorId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      creatorGeneration: 1,
      commitment: toPgBytea(new Uint8Array(32)),
      signature: toPgBytea(new Uint8Array(64)),
    }));
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs,
      }),
      get_account_keys: () => {
        throw new RequestError("keys_rate_limited");
      },
    });

    await loadGroupKeys();

    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_account_keys")).toHaveLength(1);
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G1]);
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "keys_rate_limited" });
  });

  it("writes nothing from a wrap that arrives after a sign-out advanced the auth generation", async () => {
    const mine = await useLocalAccount();
    const sealed = await hpkeSeal({
      recipientPublicRaw: mine.encryption.publicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(G1, 1, ME, 1),
      plaintext: utf8("0123456789abcdef0123456789abcdef"),
    });
    vi.mocked(rpc).mockImplementation(async () => {
      startNewSession();
      return {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [{ groupId: G1, epoch: 1, sealed: toPgBytea(sealed) }],
        pending: [],
        epochs: [],
      };
    });

    await loadGroupKeys();

    expect(await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).toBeNull();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
  });

  it("keeps a group this device created while a keyring sync was reading", async () => {
    const mine = await useLocalAccount();
    const read = Promise.withResolvers<unknown>();
    let mintedProofs: unknown[] = [];
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      if (name === "get_group_keyring_state") {
        const decoded = decode({ ...EMPTY_GROUP_STATE, epochs: mintedProofs });
        if (!decoded.ok) throw new RequestError("invalid_wire");
        return decoded.value;
      }
      const raw =
        name === "get_my_keyring_state" ? await read.promise : [keyRow({ userId: ME, generation: 1, keys: mine })];
      const decoded = decode(raw);
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    });

    const sync = loadGroupKeys();
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    mintedProofs = [wireProofRow(pending.proof)];
    await pending.commit();
    read.resolve({ groups: [], wraps: [], pending: [], epochs: [] });
    await sync;

    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("keeps held keys whose proof fails or lacks a creator row and caches the refusals", async () => {
    const mine = await useLocalAccount();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: epoch2 });
    const forged = await signedProofRow(await makeKeys(), { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 });
    const orphan = await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: OTHER, raw: epoch2 });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [forged, orphan] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toEqual(epoch1);
    await expect(epochKey(G1, 2)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 2 })).resolves.toEqual(epoch2);
    vi.mocked(rpc).mockClear();
    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(epochKey(G1, 2)).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads nothing for a held key while the directory is rate limited and verifies it once the window ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const mine = await useLocalAccount();
    const raw = utf8("0123456789abcdef0123456789abcdef");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
    let directoryLimited = true;
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
      get_account_keys: () => {
        if (directoryLimited) throw new RequestError("keys_rate_limited");
        return [keyRow({ userId: ME, generation: 1, keys: mine })];
      },
    });
    vi.mocked(rpc).mockClear();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(epochKey(G1, 1)).rejects.toMatchObject({ code: "keys_rate_limited" });
    }
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_group_keyring_state", "get_account_keys"]);

    directoryLimited = false;
    vi.setSystemTime(Date.now() + 59_999);
    await expect(epochKey(G1, 1)).rejects.toMatchObject({ code: "keys_rate_limited" });
    expect(rpc).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + 1);
    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it("refuses a valid proof for another group without deleting the held key", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const otherGroup = await signedProofRow(mine, { groupId: G2, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [otherGroup] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toEqual(raw);
    await expect(getVerificationPin(ME, ME, 1)).resolves.toBeNull();
  });

  it("locks a group with a substituted creator key on first sight and keeps the held key", async () => {
    await useLocalAccount();
    const [creator, substituted] = await Promise.all([makeKeys(), makeKeys()]);
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const valid = await signedProofRow(creator, { groupId: G1, epoch: 1, creatorId: OTHER, raw });
    let proof = await signedProofRow(substituted, {
      groupId: G1,
      epoch: 1,
      creatorId: OTHER,
      raw: new Uint8Array(32).fill(2),
    });
    let directory = substituted;
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [proof],
      }),
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: directory })],
    });

    await loadGroupKeys();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G1]);
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    await expect(getVerificationPin(ME, OTHER, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).resolves.toEqual(raw);
    await expect(inviteLinkKeyring(G1)).rejects.toMatchObject({ code: "group_locked" });

    directory = creator;
    proof = valid;
    await loadGroupKeys();
    await expect(epochKey(G1, 1)).resolves.toBeNull();
    startNewSession();
    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);
  });

  it("keeps the original held key when a mismatched state carries a different key for the same epoch", async () => {
    const mine = await useLocalAccount();
    const original = utf8("0123456789abcdef0123456789abcdef");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: original });
    const replacement = utf8("fedcba9876543210fedcba9876543210");
    const replacementWrap = toPgBytea(
      await hpkeSeal({
        recipientPublicRaw: mine.encryption.publicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(G1, 1, ME, 1),
        plaintext: replacement,
      }),
    );
    const mismatched = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw: replacement });
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [{ groupId: G1, epoch: 1, sealed: replacementWrap }],
        pending: [],
        epochs: [mismatched],
      }),
    });

    await expect(loadGroupKeys()).resolves.toBeUndefined();

    const stored = await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, original)).toBe(true);
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G1]);
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("reads a held epoch through its historical author and wraps it for the invitee's replaced key", async () => {
    const mine = await useLocalAccount();
    const author = await makeKeys();
    const successor = await makeKeys();
    const raw = utf8("0123456789abcdef0123456789abcdef");
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: author.identity.publicRaw });
    const proof = await signedProofRow(author, { groupId: G1, epoch: 1, creatorId: OTHER, raw });
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: ME, generation: 1, keys: mine }),
        keyRow({ userId: OTHER, generation: 1, keys: author, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: successor }),
      ],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [proof],
      }),
    });

    await loadGroupKeys();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);

    const wraps = await inviteeWraps({ groupId: G1, inviteeId: OTHER });

    expect(wraps.map((wrap) => [wrap.epoch, wrap.recipientId, wrap.recipientGeneration])).toEqual([[1, OTHER, 2]]);
    const opened = await hpkeOpen({
      recipientKey: await importDecryptionKey(successor.encryption.privatePkcs8),
      recipientPublicRaw: successor.encryption.publicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(G1, 1, OTHER, 2),
      sealed: fromPgBytea(wraps[0].sealed),
    });
    expect(equalBytes(opened, raw)).toBe(true);
    expect(equalBytes((await getVerificationPin(ME, OTHER, 1))!.identityPublicRaw, author.identity.publicRaw)).toBe(
      true,
    );
  });

  it("checks held keys across 150 groups with one directory lookup", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    const groups = Array.from({ length: 150 }, () => ({
      groupId: crypto.randomUUID(),
      currentEpoch: 1,
      rotationRequiredAt: null,
    }));
    const proofs = await Promise.all(
      groups.map(async ({ groupId }) => {
        await saveEpochKey({ ownerId: ME, groupId, epoch: 1, raw });
        return signedProofRow(mine, { groupId, epoch: 1, creatorId: ME, raw });
      }),
    );
    respondWith({
      get_my_keyring_state: () => ({ groups, wraps: [], pending: [], epochs: proofs }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await loadGroupKeys();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
    for (const { groupId } of groups) {
      await expect(currentEpochKey(groupId)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    }
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_my_keyring_state", "get_account_keys"]);
  });

  it("verifies proofs under the keys this device pinned without asking the directory again", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    await saveEpochKey({ ownerId: ME, groupId: G2, epoch: 1, raw });
    const genuine = await signedProofRow(theirs, { groupId: G1, epoch: 1, creatorId: OTHER, raw });
    const forged = await signedProofRow(await makeKeys(), { groupId: G2, epoch: 1, creatorId: OTHER, raw });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [G1, G2].map((groupId) => ({ groupId, currentEpoch: 1, rotationRequiredAt: null })),
        wraps: [],
        pending: [],
        epochs: [genuine, forged],
      }),
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: theirs })],
    });
    await loadGroupKeys();
    startNewSession();
    vi.mocked(rpc).mockClear();

    await loadGroupKeys();

    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_my_keyring_state"]);
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G2]);
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("opens a group from the sync under way instead of asking for that group alone", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw });
    const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [proof],
      }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    void requestGroupKeys();
    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);

    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_my_keyring_state", "get_account_keys"]);
  });

  it("runs one sync for a burst of keyring broadcasts plus one for what arrived during it", async () => {
    await useLocalAccount();
    const { promise: firstRead, resolve: release } = Promise.withResolvers<void>();
    let reads = 0;
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      if (name !== "get_my_keyring_state") throw new RequestError("unknown");
      reads += 1;
      if (reads === 1) await firstRead;
      const decoded = decode({ groups: [], wraps: [], pending: [], epochs: [] });
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    });

    const drained = requestGroupKeys();
    void requestGroupKeys();
    void requestGroupKeys();
    release();
    await drained;

    expect(reads).toBe(2);
  });

  it("starts a fresh keyring flight after an account switch and never runs the old flight's queued sync", async () => {
    await useLocalAccount();
    const reads: PromiseWithResolvers<void>[] = [];
    vi.mocked(rpc).mockImplementation(async (_name: string, _args: unknown, decode: DecodeFn) => {
      const read = Promise.withResolvers<void>();
      reads.push(read);
      await read.promise;
      const decoded = decode({ groups: [], wraps: [], pending: [], epochs: [] });
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    });

    const old = requestGroupKeys();
    void requestGroupKeys();
    startNewSession();
    const fresh = requestGroupKeys();
    expect(reads).toHaveLength(2);
    reads[0].resolve();
    await old;
    void requestGroupKeys();
    expect(reads).toHaveLength(2);
    reads[1].resolve();
    await vi.waitFor(() => expect(reads).toHaveLength(3));
    reads[2].resolve();
    await fresh;
    expect(reads).toHaveLength(3);
  });
});
