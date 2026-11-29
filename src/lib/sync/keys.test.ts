import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { deviceLabel } from "@/lib/e2ee/device-label";
import { makeEpochProof, verifyEpochProof } from "@/lib/e2ee/epoch-proof";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey, sign, type KeyPairBytes } from "@/lib/e2ee/identity";
import { sealInviteKeyring } from "@/lib/e2ee/invite-keyring";
import {
  advancePin,
  getPin,
  getVerificationPin,
  loadAccount,
  loadEpochKeyBytes,
  saveAccountBundle,
  saveEpochKey,
  wipeKeystore,
} from "@/lib/e2ee/keystore";
import {
  KEYRING_WRAP_INFO,
  accountBundleBytes,
  endorsementMessage,
  keyringWrapAad,
} from "@/lib/e2ee/labels";
import { safetyCode } from "@/lib/e2ee/safety-code";
import { detectE2eeSupport } from "@/lib/e2ee/support";
import type * as SupportModule from "@/lib/e2ee/support";
import { advanceAuthGeneration, rpc, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import {
  adoptInviteKeyring,
  approvedIdentityOf,
  contactSecurityCode,
  currentEpochKey,
  ensureAccountKeys,
  epochKey,
  identitiesFor,
  inviteeWraps,
  inviteLinkKeyring,
  keyringWrapsForMembers,
  newGroupKeyring,
  refreshKeyringIdentities,
  rememberContactKey,
  releaseReshare,
  requestKeyringSync,
  restoreAccountBundle,
  rotateGroupIfRequired,
  startWithoutBackup,
  syncKeyrings,
  withCurrentEpoch,
  type WrapInput,
} from "./keys";
import { decodeGroupKeyringState, decodeMyKeyringState } from "./keyring-wire";
import { reshareKey, useKeyStore } from "@/stores/key-store";

const authState = vi.hoisted((): {
  generation: number;
  sessionUserId: string | null;
  listeners: Set<(generation: number) => void>;
} => ({ generation: 0, sessionUserId: null, listeners: new Set() }));
vi.mock("@/lib/sync/client", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: authState.sessionUserId === null ? null : { user: { id: authState.sessionUserId } } },
      }),
    },
  }),
  getAuthGeneration: () => authState.generation,
  onAuthGenerationChange: (listener: (generation: number) => void) => {
    authState.listeners.add(listener);
    return () => authState.listeners.delete(listener);
  },
  advanceAuthGeneration: () => {
    authState.generation += 1;
    for (const listener of authState.listeners) listener(authState.generation);
    return authState.generation;
  },
}));

vi.mock("@/lib/e2ee/support", async (importOriginal) => {
  const actual = await importOriginal<typeof SupportModule>();
  return { ...actual, detectE2eeSupport: vi.fn(actual.detectE2eeSupport) };
});

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const G1 = "33333333-3333-4333-8333-333333333333";
const G2 = "44444444-4444-4444-8444-444444444444";
const G3 = "66666666-6666-4666-8666-666666666666";
const DEVICE_ID = "55555555-5555-4555-8555-555555555555";

type Generated = { identity: KeyPairBytes; encryption: KeyPairBytes };

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

async function makeKeys(): Promise<Generated> {
  const [identity, encryption] = await Promise.all([
    generateIdentityKeyPair(),
    generateEncryptionKeyPair(),
  ]);
  return { identity, encryption };
}

function keyRow(input: {
  userId: string;
  generation: number;
  keys: Generated;
  endorsement?: Uint8Array;
  superseded?: boolean;
}) {
  return {
    userId: input.userId,
    generation: input.generation,
    identityPublicKey: toPgBytea(input.keys.identity.publicRaw),
    encryptionPublicKey: toPgBytea(input.keys.encryption.publicRaw),
    endorsement: input.endorsement ? toPgBytea(input.endorsement) : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    supersededAt: input.superseded ? "2026-01-02T00:00:00.000Z" : null,
  };
}

async function signedProofRow(
  signer: Generated,
  input: { groupId: string; epoch: number; creatorId: string; raw: Uint8Array },
) {
  const signingKey = await importSigningKey(signer.identity.privatePkcs8);
  const { commitment, signature, ...fields } = await makeEpochProof({ ...input, creatorGeneration: 1, signingKey });
  return { ...fields, commitment: toPgBytea(commitment), signature: toPgBytea(signature) };
}

const EMPTY_GROUP_STATE = { currentEpoch: 1, rotationRequiredAt: null, members: [], pending: [], myWraps: [], epochs: [] };
const NO_GROUP_STATE: Record<string, () => unknown> = {
  get_group_keyring_state: () => EMPTY_GROUP_STATE,
};

function respondWith(handlers: Record<string, () => unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
    const handler = handlers[name] ?? NO_GROUP_STATE[name];
    if (!handler) throw new LedgerError("unknown", { message: `unexpected rpc: ${String(name)}` });
    const decoded = decode(await handler());
    if (!decoded.ok) throw new LedgerError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockResolvedValue(undefined);
}

async function useLocalAccount(): Promise<Generated> {
  const keys = await makeKeys();
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8),
  });
  useKeyStore.getState().setAccount((await loadAccount(ME))!);
  return keys;
}

describe("keyring state epochs", () => {
  const myState = { groups: [], wraps: [], pending: [] };
  const groupState = { currentEpoch: 1, rotationRequiredAt: null, members: [], pending: [], myWraps: [] };
  const signedProof = async () =>
    signedProofRow(await makeKeys(), {
      groupId: G1,
      epoch: 1,
      creatorId: ME,
      raw: utf8("0123456789abcdef0123456789abcdef"),
    });

  it("decodes both states with committed epochs", async () => {
    const proof = await signedProof();
    expect(decodeMyKeyringState({ ...myState, epochs: [proof] }).ok).toBe(true);
    expect(decodeGroupKeyringState({ ...groupState, epochs: [proof] }).ok).toBe(true);
  });

  it("requires epochs in both states", () => {
    expect(decodeMyKeyringState(myState).ok).toBe(false);
    expect(decodeGroupKeyringState(groupState).ok).toBe(false);
  });

  it("rejects malformed epochs in both states", async () => {
    const proof = await signedProof();
    const malformed = [
      {},
      [{ ...proof, commitment: toPgBytea(new Uint8Array(31)) }],
      [{ ...proof, signature: toPgBytea(new Uint8Array(63)) }],
      [{ ...proof, epoch: 0 }],
      [{ ...proof, extra: true }],
    ];
    for (const epochs of malformed) {
      expect(decodeMyKeyringState({ ...myState, epochs }).ok).toBe(false);
      expect(decodeGroupKeyringState({ ...groupState, epochs }).ok).toBe(false);
    }
  });

  it("still rejects unknown top-level keys beside epochs", () => {
    expect(decodeMyKeyringState({ ...myState, epochs: [], extra: [] }).ok).toBe(false);
    expect(decodeGroupKeyringState({ ...groupState, epochs: [], extra: [] }).ok).toBe(false);
  });
});

describe("keys", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    advanceAuthGeneration();
    authState.sessionUserId = ME;
    useKeyStore.getState().reset();
    await wipeKeystore();
  });

  it("registers silently on first sign-in and becomes ready", async () => {
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });

    await ensureAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("ready");
    expect(useKeyStore.getState().account?.generation).toBe(1);
    expect(rpc).toHaveBeenCalledWith("get_account_keys", { p_user_ids: [ME] }, expect.any(Function));
    expect(rpc).toHaveBeenCalledWith(
      "register_account_keys",
      {
        p_identity_public_key: expect.stringMatching(/^\\x[0-9a-f]{64}$/),
        p_encryption_public_key: expect.stringMatching(/^\\x[0-9a-f]{64}$/),
        p_device_label: deviceLabel(navigator.userAgent),
      },
      expect.any(Function),
    );
    expect((await loadAccount(ME))?.generation).toBe(1);
  });

  it("asks this browser once to keep a new account's keys and flags the backup offer when it refuses", async () => {
    const persist = vi.fn(async () => false);
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent, storage: { persist } });
    try {
      respondWith({
        get_account_keys: () => [],
        register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
        get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
      });
      await ensureAccountKeys(ME);
      await vi.waitFor(() => expect(useKeyStore.getState().durableStorageDenied).toBe(true));
      useKeyStore.getState().setStatus("needs_unlock");
      await startWithoutBackup();
      expect(persist).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports needs_unlock when the server holds keys this device cannot open", async () => {
    const mine = await makeKeys();
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 2, keys: mine })],
    });

    await ensureAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("needs_unlock");
    expect(useKeyStore.getState().account).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith(
      "register_account_keys",
      expect.anything(),
      expect.any(Function),
    );
  });

  it("requires the user, generation and both directory keys before registering or storing", async () => {
    const [keys, different] = await Promise.all([makeKeys(), makeKeys()]);
    const row = keyRow({ userId: ME, generation: 1, keys });
    useKeyStore.getState().setUserId(ME);
    for (const [userId, generation, identity, encryption] of [
      [OTHER, 1, keys.identity, keys.encryption],
      [ME, 2, keys.identity, keys.encryption],
      [ME, 1, different.identity, keys.encryption],
      [ME, 1, keys.identity, different.encryption],
    ] as const) {
      respondWith({ get_account_keys: () => [row] });
      const bundle = accountBundleBytes(userId, generation, identity.privatePkcs8, encryption.privatePkcs8);
      await expect(restoreAccountBundle({ userId: ME, bundle, auth: authState.generation })).rejects.toMatchObject({ code: "stale_account_key" });
      expect(rpcVoid).not.toHaveBeenCalled();
      expect(await loadAccount(ME)).toBeNull();
    }
  });

  it("retains restored keys when keyring sync fails and retries without registering again", async () => {
    const keys = await makeKeys();
    useKeyStore.getState().setUserId(ME);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys })] });
    const bundle = accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8);
    await expect(restoreAccountBundle({ userId: ME, bundle, auth: authState.generation })).rejects.toThrow();
    expect((await loadAccount(ME))?.generation).toBe(1);
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    respondWith({ get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }) });
    await ensureAccountKeys(ME);
    await syncKeyrings();
    expect(useKeyStore.getState().status).toBe("ready");
    expect(rpcVoid).toHaveBeenCalledExactlyOnceWith("register_device", { p_label: deviceLabel(navigator.userAgent) });
  });

  it("becomes ready from the local keystore without touching the network", async () => {
    const keys = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 3,
      bundle: accountBundleBytes(ME, 3, keys.identity.privatePkcs8, keys.encryption.privatePkcs8),
    });

    await ensureAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("ready");
    expect(useKeyStore.getState().account?.generation).toBe(3);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shares one key check between concurrent callers, so a first device registers once", async () => {
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });

    await Promise.all([ensureAccountKeys(ME), ensureAccountKeys(ME)]);

    const registrations = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "register_account_keys");
    expect(registrations).toHaveLength(1);
    expect(useKeyStore.getState().status).toBe("ready");
  });

  it("lets a write on a cold load wait for the session's keys instead of failing", async () => {
    const mine = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8),
    });
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });

    expect(pending.wraps.map((wrap) => wrap.recipientId)).toEqual([ME]);
    expect(useKeyStore.getState().status).toBe("ready");
  });

  it("refuses a write with account_locked when this device cannot open the account", async () => {
    const mine = await makeKeys();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    await expect(newGroupKeyring({ groupId: G1, memberIds: [] })).rejects.toMatchObject({
      code: "account_locked",
    });
    expect(useKeyStore.getState().status).toBe("needs_unlock");
  });

  it("never wraps with another account's keys left in memory", async () => {
    const mine = await makeKeys();
    const theirs = await makeKeys();
    await saveAccountBundle({
      userId: OTHER,
      generation: 1,
      bundle: accountBundleBytes(OTHER, 1, theirs.identity.privatePkcs8, theirs.encryption.privatePkcs8),
    });
    const stale = await loadAccount(OTHER);
    if (!stale) throw new Error("expected the other account to load");
    useKeyStore.getState().setAccount(stale);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    await expect(newGroupKeyring({ groupId: G1, memberIds: [] })).rejects.toMatchObject({
      code: "account_locked",
    });
    expect(useKeyStore.getState().account).toBeNull();
  });

  it("reports unsupported when the device cannot do E2EE", async () => {
    vi.mocked(detectE2eeSupport).mockResolvedValueOnce({ ok: false, missing: ["indexeddb"] });

    await ensureAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("unsupported");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("pins the active generation on first contact (TOFU)", async () => {
    const theirs = await makeKeys();
    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: theirs })],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(equalBytes(view.trusted!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
    expect(equalBytes(view.trusted!.encryptionPublicRaw, theirs.encryption.publicRaw)).toBe(true);
    expect(view.newerUntrusted).toBeNull();
    const pin = await getPin(OTHER);
    expect(pin?.generation).toBe(1);
    expect(equalBytes(pin!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
  });

  it("adopts an endorsed upgrade and moves the pin silently", async () => {
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    const endorsement = await sign(
      await importSigningKey(gen1.identity.privatePkcs8),
      endorsementMessage(OTHER, 2, gen2.identity.publicRaw, gen2.encryption.publicRaw),
    );
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2, endorsement }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(2);
    expect(view.newerUntrusted).toBeNull();
    const pin = await getPin(OTHER);
    expect(pin?.generation).toBe(2);
    expect(equalBytes(pin!.identityPublicRaw, gen2.identity.publicRaw)).toBe(true);
  });

  it("keeps the pin and reports an unendorsed newer generation", async () => {
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2 }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(view.newerUntrusted).toEqual({ generation: 2 });
    expect((await getPin(OTHER))?.generation).toBe(1);
  });

  it("trusts nothing when the server swaps the pinned generation's key, and refuses to wrap for it", async () => {
    const pinned = await makeKeys();
    const substitute = await makeKeys();
    await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: pinned.identity.publicRaw });
    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: substitute })],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted).toBeNull();
    expect(view.newerUntrusted).toEqual({ generation: 1 });
    expect(equalBytes((await getPin(OTHER))!.identityPublicRaw, pinned.identity.publicRaw)).toBe(true);
    expect(useKeyStore.getState().changedIdentities[OTHER]).toEqual({ generation: 1, endorsed: false });
    await expect(
      keyringWrapsForMembers({ groupId: G1, epoch: 1, raw: new Uint8Array(32), memberIds: [OTHER] }),
    ).rejects.toMatchObject({ code: "identity_changed" });
  });

  it("rejects an endorsement signed by someone else", async () => {
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    const attacker = await makeKeys();
    await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    const forged = await sign(
      await importSigningKey(attacker.identity.privatePkcs8),
      endorsementMessage(OTHER, 2, gen2.identity.publicRaw, gen2.encryption.publicRaw),
    );
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2, endorsement: forged }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(view.newerUntrusted).toEqual({ generation: 2 });
    expect((await getPin(OTHER))?.generation).toBe(1);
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
        epochs: [],
      }),
    });

    await syncKeyrings();

    expect(rpc).toHaveBeenCalledWith("get_my_keyring_state", {}, expect.any(Function));
    const stored = await loadEpochKeyBytes({ groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, epoch1)).toBe(true);
    const state = useKeyStore.getState();
    expect(state.lockedGroupIds).toEqual([G2]);
    expect(state.pendingReshares).toEqual({ [G2]: [{ userId: OTHER, generation: 3 }] });
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    await expect(currentEpochKey(G2)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("stores a wrap whose proof verifies or is absent, and skips one a stranger signed", async () => {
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

    await syncKeyrings();

    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toEqual(key);
    await expect(loadEpochKeyBytes({ groupId: G2, epoch: 1 })).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G3, epoch: 1 })).resolves.toEqual(key);
  });

  it("releaseReshare pins the target and sends exactly one wrap per epoch", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ groupId: G1, epoch: 2, raw: epoch2 });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [{ groupId: G1, userId: OTHER, generation: 2 }],
        epochs: [],
      }),
    });
    await syncKeyrings();
    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 2, keys: theirs })],
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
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
    const pin = await getPin(OTHER);
    expect(pin?.generation).toBe(2);
    expect(equalBytes(pin!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
  });

  describe("releaseReshare outcomes", () => {
    const target = { groupId: G1, userId: OTHER, generation: 2 };
    const key = reshareKey(target);
    let theirs: Generated;
    const input = () => ({ ...target, approvedIdentity: theirs.identity.publicRaw });

    beforeEach(async () => {
      await useLocalAccount();
      theirs = await makeKeys();
      await saveEpochKey({ groupId: G1, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });
      const keyring = {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      };
      respondWith({ get_my_keyring_state: () => keyring });
      await syncKeyrings();
      respondWith({
        get_account_keys: () => [keyRow({ userId: OTHER, generation: 2, keys: theirs })],
        get_my_keyring_state: () => keyring,
      });
    });

    it("concurrent releases of one tuple send one fulfill_reshare", async () => {
      await Promise.all([releaseReshare(input()), releaseReshare(input())]);

      expect(rpcVoid).toHaveBeenCalledTimes(1);
    });

    it("an obsolete request closes without pinning and refreshes the keyring", async () => {
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("request_obsolete"));

      await releaseReshare(input());

      expect(useKeyStore.getState().reshareActions).toEqual({});
      expect(await getPin(OTHER)).toBeNull();
      expect(vi.mocked(rpc).mock.calls.slice(-1).map(([name]) => name)).toEqual(["get_my_keyring_state"]);
    });

    it("a failed release stays retryable and a retry pins the new generation", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("unknown"));

      await releaseReshare(input());
      expect(Object.values(useKeyStore.getState().reshareActions)).toEqual(["error"]);

      await releaseReshare(input());
      expect(Object.values(useKeyStore.getState().reshareActions)).toEqual(["done"]);
      expect((await getPin(OTHER))?.generation).toBe(2);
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
      expect(await getPin(OTHER)).toBeNull();
      expect(rpc).not.toHaveBeenLastCalledWith("get_my_keyring_state", {}, expect.any(Function));
    });

    it("does not flag first contact as changed and releases using the rendered identity", async () => {
      useKeyStore.getState().setPendingReshares({ [G1]: [target] });
      const views = await refreshKeyringIdentities([OTHER]);

      expect(views.get(OTHER)).toEqual({ trusted: null, newerUntrusted: null });
      expect(useKeyStore.getState().changedIdentities[OTHER]).toBeUndefined();
      expect((await contactSecurityCode(OTHER)).changed).toBe(false);
      expect(await getPin(OTHER)).toBeNull();
      const approvedIdentity = approvedIdentityOf(key);
      expect(approvedIdentity).toEqual(theirs.identity.publicRaw);

      await releaseReshare({ ...target, approvedIdentity });

      expect(rpcVoid).toHaveBeenCalledOnce();
      expect(useKeyStore.getState().reshareActions[key]).toBe("done");
      expect(await getPin(OTHER)).toEqual({ generation: target.generation, identityPublicRaw: approvedIdentity });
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
      expect(await getPin(OTHER)).toBeNull();
      expect(useKeyStore.getState().reshareActions[key]).toBe("error");
    });

    it("treats requests behind the current pin as obsolete", async () => {
      const identityPublicRaw = theirs.identity.publicRaw;
      await advancePin({ userId: OTHER, generation: 5, identityPublicRaw });

      await releaseReshare({ ...input(), generation: 3 });

      expect(rpcVoid).not.toHaveBeenCalled();
      expect(await getPin(OTHER)).toEqual({ generation: 5, identityPublicRaw });
      expect(useKeyStore.getState().reshareActions).toEqual({});
      expect(vi.mocked(rpc).mock.calls.slice(-1).map(([name]) => name)).toEqual(["get_my_keyring_state"]);
    });

    it.each(["release", "concurrent refresh"] as const)("uses the endorsed recipient during %s", async (mode) => {
      const first = await makeKeys();
      const next = await makeKeys();
      const gen = { userId: OTHER, generation: 1 };
      await advancePin({ ...gen, identityPublicRaw: first.identity.publicRaw });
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
      expect(await getPin(OTHER)).toEqual({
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

  it("contactSecurityCode shows the shared code and flags a new generation", async () => {
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    const me = { userA: ME, identityA: mine.identity.publicRaw, encryptionA: mine.encryption.publicRaw };
    respondWith({ get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: theirs })] });
    const first = await contactSecurityCode(OTHER);
    const firstCode = await safetyCode({
      ...me, userB: OTHER, identityB: theirs.identity.publicRaw, encryptionB: theirs.encryption.publicRaw,
    });
    expect(first).toEqual({ code: firstCode, changed: false, identity: theirs.identity.publicRaw, generation: 1 });

    const next = await makeKeys();
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: next }),
      ],
    });
    const second = await contactSecurityCode(OTHER);
    const nextCode = await safetyCode({
      ...me, userB: OTHER, identityB: next.identity.publicRaw, encryptionB: next.encryption.publicRaw,
    });
    expect(second).toEqual({ code: nextCode, changed: true, identity: next.identity.publicRaw, generation: 2 });
  });

  it("contactSecurityCode rejects a recipient without active keys", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    respondWith({ get_account_keys: () => [] });
    await expect(contactSecurityCode(OTHER)).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });

    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded: true })],
    });
    await expect(contactSecurityCode(OTHER)).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });
  });

  it("refreshKeyringIdentities clears the changed flag only when endorsed", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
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
    expect((await getPin(OTHER))?.generation).toBe(2);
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
      advanceAuthGeneration();
      return {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [{ groupId: G1, epoch: 1, sealed: toPgBytea(sealed) }],
        pending: [],
        epochs: [],
      };
    });

    await syncKeyrings();

    expect(await loadEpochKeyBytes({ groupId: G1, epoch: 1 })).toBeNull();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
    expect(useKeyStore.getState().pendingReshares).toEqual({});
  });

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
    expect(await loadEpochKeyBytes({ groupId: G1, epoch: 1 })).toBeNull();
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

    const stored = await loadEpochKeyBytes({ groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, opened)).toBe(true);
    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("signs a new group's epoch-1 proof with the creator's identity key", async () => {
    const mine = await useLocalAccount();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await pending.commit();
    const raw = await loadEpochKeyBytes({ groupId: G1, epoch: 1 });
    if (!raw) throw new Error("expected the epoch-1 key");

    expect(pending.proof).toMatchObject({ groupId: G1, epoch: 1, creatorId: ME, creatorGeneration: 1 });
    const valid = await verifyEpochProof({ proof: pending.proof, raw, identityPublicRaw: mine.identity.publicRaw });
    expect(valid).toBe(true);
  });

  it("re-syncs keyrings once and wraps nothing for a group that has no keyring", async () => {
    await useLocalAccount();
    respondWith({ get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }) });
    await syncKeyrings();
    vi.mocked(rpc).mockClear();

    await expect(inviteeWraps({ groupId: G1, inviteeId: OTHER })).resolves.toBeNull();
    expect(vi.mocked(rpc).mock.calls.map((call) => call[0])).toEqual(["get_my_keyring_state"]);
  });

  it("wraps every held epoch for the invitee and refuses an invitee without keys", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    await saveEpochKey({ groupId: G1, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });
    await saveEpochKey({ groupId: G1, epoch: 2, raw: utf8("fedcba9876543210fedcba9876543210") });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
    });
    await syncKeyrings();

    respondWith({ get_account_keys: () => [] });
    await expect(inviteeWraps({ groupId: G1, inviteeId: OTHER })).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });

    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 3, keys: theirs })],
    });
    const wraps = await inviteeWraps({ groupId: G1, inviteeId: OTHER });
    expect(wraps?.map((wrap) => [wrap.epoch, wrap.recipientId, wrap.recipientGeneration])).toEqual([
      [1, OTHER, 3],
      [2, OTHER, 3],
    ]);
  });

  it("wraps for a new contact through the key their handle lookup returned, within one session", async () => {
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    const key = {
      generation: 2,
      identityPublicKey: toPgBytea(theirs.identity.publicRaw),
      encryptionPublicKey: toPgBytea(theirs.encryption.publicRaw),
      endorsement: null,
    };
    const lookupStartedAt = authState.generation;
    rememberContactKey(OTHER, key, lookupStartedAt);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [OTHER] });
    expect(pending.wraps.map((wrap) => [wrap.recipientId, wrap.recipientGeneration])).toEqual([
      [ME, 1],
      [OTHER, 2],
    ]);

    advanceAuthGeneration();
    rememberContactKey(OTHER, key, lookupStartedAt);
    await expect(newGroupKeyring({ groupId: G2, memberIds: [OTHER] })).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });
  });

  it("keeps a group this device created while a keyring sync was reading", async () => {
    const mine = await useLocalAccount();
    const read = Promise.withResolvers<unknown>();
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      if (name === "get_group_keyring_state") return EMPTY_GROUP_STATE;
      const raw = name === "get_my_keyring_state" ? await read.promise : [keyRow({ userId: ME, generation: 1, keys: mine })];
      const decoded = decode(raw);
      if (!decoded.ok) throw new LedgerError("invalid_wire");
      return decoded.value;
    });

    const sync = syncKeyrings();
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await pending.commit();
    read.resolve({ groups: [], wraps: [], pending: [], epochs: [] });
    await sync;

    await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 1, key: expect.anything() });
  });

  it("keeps held keys whose proof fails or lacks a creator row and caches the refusals", async () => {
    const mine = await useLocalAccount();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ groupId: G1, epoch: 2, raw: epoch2 });
    const forged = await signedProofRow(await makeKeys(), { groupId: G1, epoch: 1, creatorId: ME, raw: epoch1 });
    const orphan = await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: OTHER, raw: epoch2 });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [forged, orphan] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toEqual(epoch1);
    await expect(epochKey(G1, 2)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 2 })).resolves.toEqual(epoch2);
    vi.mocked(rpc).mockClear();
    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(epochKey(G1, 2)).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a valid proof for another group without deleting the held key", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ groupId: G1, epoch: 1, raw });
    const otherGroup = await signedProofRow(mine, { groupId: G2, epoch: 1, creatorId: ME, raw });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [otherGroup] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await expect(epochKey(G1, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toEqual(raw);
    await expect(getVerificationPin(ME, 1)).resolves.toBeNull();
  });

  it("locks a group with a substituted creator key on first sight and keeps the held key", async () => {
    await useLocalAccount();
    const [creator, substituted] = await Promise.all([makeKeys(), makeKeys()]);
    const raw = new Uint8Array(32).fill(1);
    await saveEpochKey({ groupId: G1, epoch: 1, raw });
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

    await syncKeyrings();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([G1]);
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    await expect(getVerificationPin(OTHER, 1)).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toEqual(raw);
    await expect(inviteLinkKeyring(G1)).rejects.toMatchObject({ code: "group_locked" });

    directory = creator;
    proof = valid;
    await syncKeyrings();
    await expect(epochKey(G1, 1)).resolves.toBeNull();
    advanceAuthGeneration();
    await expect(epochKey(G1, 1)).resolves.toBeInstanceOf(CryptoKey);
  });

  it("checks held keys across 150 groups with one directory lookup", async () => {
    const mine = await useLocalAccount();
    const raw = new Uint8Array(32).fill(1);
    const groups = Array.from({ length: 150 }, () => ({
      groupId: crypto.randomUUID(),
      currentEpoch: 1,
      rotationRequiredAt: null,
    }));
    const proofs = await Promise.all(groups.map(async ({ groupId }) => {
      await saveEpochKey({ groupId, epoch: 1, raw });
      return signedProofRow(mine, { groupId, epoch: 1, creatorId: ME, raw });
    }));
    respondWith({
      get_my_keyring_state: () => ({ groups, wraps: [], pending: [], epochs: proofs }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await syncKeyrings();
    expect(useKeyStore.getState().lockedGroupIds).toEqual([]);
    for (const { groupId } of groups) {
      await expect(currentEpochKey(groupId)).resolves.toEqual({ epoch: 1, key: expect.anything() });
    }
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual([
      "get_my_keyring_state",
      "get_account_keys",
    ]);
  });

  it("seals every held epoch into a link keyring a joiner can adopt", async () => {
    const mine = await useLocalAccount();
    const epoch1 = utf8("0123456789abcdef0123456789abcdef");
    const epoch2 = utf8("fedcba9876543210fedcba9876543210");
    await saveEpochKey({ groupId: G1, epoch: 1, raw: epoch1 });
    await saveEpochKey({ groupId: G1, epoch: 2, raw: epoch2 });
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G1, currentEpoch: 2, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
    });
    await syncKeyrings();

    const link = await inviteLinkKeyring(G1);
    if (!link) throw new Error("expected a sealed keyring for a keyringed group");

    await wipeKeystore();
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8),
    });
    await adoptInviteKeyring({ groupId: G1, currentEpoch: 2, linkKey: link.linkKey, sealed: link.sealed });

    const stored = await loadEpochKeyBytes({ groupId: G1, epoch: 2 });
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
    const link = await sealInviteKeyring(G1, [{ epoch: 1, key }, { epoch: 2, key: laterKey }]);
    const forged = await signedProofRow(await makeKeys(), { groupId: G1, epoch: 1, creatorId: ME, raw: key });
    const valid = await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: laterKey });
    respondWith({
      get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [forged, valid] }),
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
    });

    await adoptInviteKeyring({ groupId: G1, currentEpoch: 2, ...link });
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toBeNull();
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 2 })).resolves.toEqual(laterKey);
    expect(rpcVoid).toHaveBeenCalledWith("upload_self_wraps", {
      p_group_id: G1,
      p_wraps: [expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 })],
    });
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

    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toBeNull();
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
    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toBeNull();

    await saveEpochKey({ groupId: G1, epoch: 1, raw: held });
    await adoptInviteKeyring({ groupId: G1, currentEpoch: 1, linkKey: sealedOne.linkKey, sealed: sealedOne.sealed });

    const stored = await loadEpochKeyBytes({ groupId: G1, epoch: 1 });
    expect(stored !== null && equalBytes(stored, held)).toBe(true);
    expect(rpcVoid).not.toHaveBeenCalled();
  });

  it("seals no link keyring for a group without one, and refuses one this device cannot open", async () => {
    await useLocalAccount();
    respondWith({
      get_my_keyring_state: () => ({
        groups: [{ groupId: G2, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [],
        pending: [],
        epochs: [],
      }),
    });
    await syncKeyrings();

    await expect(inviteLinkKeyring(G1)).resolves.toBeNull();
    await expect(inviteLinkKeyring(G2)).rejects.toMatchObject({ code: "group_locked" });
  });

  describe("rotation", () => {
    const FLAGGED_AT = "2026-11-02T00:00:00.000Z";
    let flaggedAt: string | null = FLAGGED_AT;
    let theirRows: unknown[] = [];
    let keyringRead = Promise.resolve();

    async function flagGroupFor(mine: Generated, myStatus: "invited" | "accepted", superseded = false): Promise<Generated> {
      const theirs = await makeKeys();
      const active = superseded ? await makeKeys() : theirs;
      if (superseded) await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: theirs.identity.publicRaw });
      flaggedAt = FLAGGED_AT;
      theirRows = [
        keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded }),
        ...(superseded ? [keyRow({ userId: OTHER, generation: 2, keys: active })] : []),
      ];
      respondWith({
        get_my_keyring_state: async () => {
          const snapshot = { groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: flaggedAt }], wraps: [], pending: [], epochs: [] };
          await keyringRead;
          return snapshot;
        },
        get_group_keyring_state: () => ({
          currentEpoch: 1,
          rotationRequiredAt: flaggedAt,
          members: [
            { userId: ME, status: myStatus, generation: 1 },
            { userId: OTHER, status: "invited", generation: superseded ? 2 : 1 },
          ],
          pending: [],
          myWraps: [],
          epochs: [],
        }),
        get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine }), ...theirRows],
      });
      await syncKeyrings();
      return theirs;
    }

    it("names the member a rotation waits on, joins a repeated attempt, and clears once the group rotates", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const registered = theirRows;
      theirRows = [];

      const attempt = rotateGroupIfRequired(G1);
      expect(rotateGroupIfRequired(G1)).toBe(attempt);
      await expect(attempt).rejects.toMatchObject({ code: "recipient_has_no_keys" });
      expect(useKeyStore.getState().rotationBlockers).toEqual({ [G1]: { code: "recipient_has_no_keys", memberId: OTHER } });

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
      await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: theirs.identity.publicRaw });
      theirRows = [keyRow({ userId: OTHER, generation: 1, keys: await makeKeys() })];

      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "identity_changed" });
      await syncKeyrings();
      expect(useKeyStore.getState().rotationBlockers).toEqual({ [G1]: { code: "identity_changed", memberId: OTHER } });

      flaggedAt = null;
      await syncKeyrings();
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
      expect(useKeyStore.getState().rotationRequiredGroupIds).toEqual([]);
    });

    it("keeps memberless refusals as blockers only while this account's group is flagged", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("recipient_has_no_keys"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "recipient_has_no_keys" });
      expect(useKeyStore.getState().rotationBlockers[G1]).toEqual({ code: "recipient_has_no_keys", memberId: null });

      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("rotate_rate_limited"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "rotate_rate_limited" });
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("network"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "network" });
      expect(useKeyStore.getState().rotationBlockers[G1]).toEqual({ code: "rotate_rate_limited" });

      useKeyStore.getState().setRotationBlocker(G1, null);
      vi.mocked(rpcVoid).mockImplementationOnce(async () => {
        advanceAuthGeneration();
        throw new LedgerError("rotate_rate_limited");
      });
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "rotate_rate_limited" });
      useKeyStore.getState().setRotationRequiredGroupIds([]);
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("rotate_rate_limited"));
      await expect(rotateGroupIfRequired(G1)).rejects.toMatchObject({ code: "rotate_rate_limited" });
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
    });

    it("wraps to a still-valid pinned generation without a blocker", async () => {
      const theirs = await flagGroupFor(await useLocalAccount(), "accepted");
      await advancePin({ userId: OTHER, generation: 1, identityPublicRaw: theirs.identity.publicRaw });
      theirRows = [
        keyRow({ userId: OTHER, generation: 1, keys: theirs, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: await makeKeys() }),
      ];

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      expect(rpcVoid).toHaveBeenCalledWith("rotate_group_epoch", expect.objectContaining({
        p_wraps: expect.arrayContaining([expect.objectContaining({ recipientId: OTHER, recipientGeneration: 1 })]),
      }));
      expect(useKeyStore.getState().rotationBlockers).toEqual({});
    });

    it("lets no slow keyring read put back the flag or the epoch a rotation replaced", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const slowRead = Promise.withResolvers<void>();
      keyringRead = slowRead.promise;
      const staleSync = syncKeyrings();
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
      if (!("p_commitment" in rotation) || !("p_signature" in rotation) || typeof rotation.p_signature !== "string") {
        throw new Error("expected a committed rotation");
      }
      const rotated = await loadEpochKeyBytes({ groupId: G1, epoch: 2 });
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

    it("rotates once using a recipient's trusted superseded generation", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted", true);

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      expect(rpcVoid).toHaveBeenCalledTimes(1);
      expect(rpcVoid).toHaveBeenCalledWith("rotate_group_epoch", expect.objectContaining({
        p_wraps: [
          expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 }),
          expect.objectContaining({ epoch: 2, recipientId: OTHER, recipientGeneration: 1 }),
        ],
      }));
    });

    it("leaves the rotation to a member when this account is only invited", async () => {
      await flagGroupFor(await useLocalAccount(), "invited");

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(false);

      expect(rpcVoid).not.toHaveBeenCalledWith("rotate_group_epoch", expect.anything());
    });

    it("keeps no key of its own when another member rotated first", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("stale_epoch"));
      vi.mocked(rpc).mockClear();

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(false);

      expect(rpc).toHaveBeenCalledWith("get_my_keyring_state", {}, expect.any(Function));
      await expect(loadEpochKeyBytes({ groupId: G1, epoch: 2 })).resolves.toBeNull();
      await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    });

    it("reads the members again when someone joined between the read and the rotation", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      vi.mocked(rpcVoid).mockRejectedValueOnce(new LedgerError("incomplete_wraps"));
      vi.mocked(rpc).mockClear();

      await expect(rotateGroupIfRequired(G1)).resolves.toBe(true);

      const stateReads = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "get_group_keyring_state");
      expect(stateReads).toHaveLength(2);
      await expect(currentEpochKey(G1)).resolves.toEqual({ epoch: 2, key: expect.anything() });
    });

    it("writes once more after rotating a group the server refused to write into", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const write = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new LedgerError("epoch_rotation_required"))
        .mockResolvedValueOnce("written");

      await expect(withCurrentEpoch(G1, write)).resolves.toBe("written");

      expect(write).toHaveBeenCalledTimes(2);
      expect(rpcVoid).toHaveBeenCalledWith("rotate_group_epoch", expect.objectContaining({ p_expected_epoch: 1 }));
    });

    it("passes any other refusal through without writing again", async () => {
      await flagGroupFor(await useLocalAccount(), "accepted");
      const write = vi.fn<() => Promise<string>>().mockRejectedValue(new LedgerError("stale_version"));

      await expect(withCurrentEpoch(G1, write)).rejects.toMatchObject({ code: "stale_version" });

      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  it("runs one sync for a burst of keyring broadcasts plus one for what arrived during it", async () => {
    await useLocalAccount();
    const { promise: firstRead, resolve: release } = Promise.withResolvers<void>();
    let reads = 0;
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      if (name !== "get_my_keyring_state") throw new LedgerError("unknown");
      reads += 1;
      if (reads === 1) await firstRead;
      const decoded = decode({ groups: [], wraps: [], pending: [], epochs: [] });
      if (!decoded.ok) throw new LedgerError("invalid_wire");
      return decoded.value;
    });

    const drained = requestKeyringSync();
    void requestKeyringSync();
    void requestKeyringSync();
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
      if (!decoded.ok) throw new LedgerError("invalid_wire");
      return decoded.value;
    });

    const old = requestKeyringSync();
    void requestKeyringSync();
    advanceAuthGeneration();
    const fresh = requestKeyringSync();
    expect(reads).toHaveLength(2);
    reads[0].resolve();
    await old;
    void requestKeyringSync();
    expect(reads).toHaveLength(2);
    reads[1].resolve();
    await vi.waitFor(() => expect(reads).toHaveLength(3));
    reads[2].resolve();
    await fresh;
    expect(reads).toHaveLength(3);
  });

  it("keeps a late epoch load and a late group key commit out of the next account", async () => {
    const mine = await useLocalAccount();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });
    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });
    await saveEpochKey({ groupId: G2, epoch: 1, raw: utf8("0123456789abcdef0123456789abcdef") });

    const lateLoad = epochKey(G2, 1);
    advanceAuthGeneration();
    await expect(lateLoad).resolves.toBeNull();
    await pending.commit();

    await expect(loadEpochKeyBytes({ groupId: G1, epoch: 1 })).resolves.toBeNull();
    await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });
    await wipeKeystore();
    await expect(epochKey(G2, 1)).resolves.toBeNull();
  });
});
