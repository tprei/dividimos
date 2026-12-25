import { EMPTY_GROUP_STATE, resetKeysTest, useLocalAccount, respondWith } from "@/test/keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { equalBytes, fromPgBytea, utf8 } from "@/shared/kernel/bytes";
import { hpkeOpen, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { advancePin, getPin } from "@/keys/infrastructure/key-pin-storage";
import { saveEpochKey } from "@/keys/infrastructure/epoch-key-storage";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { decodeWire, PgByteaHex, WireId, WireInt } from "@/shared/kernel/wire";
import { G1, keyRow, makeKeys, signedProofRow, ME, OTHER, type Generated } from "@/test/keys-test-fixtures";
import { loadGroupKeys } from "@/keys/application/load-group-keys";

const THIRD = "77777777-7777-4777-8777-777777777777";
const epoch1 = utf8("0123456789abcdef0123456789abcdef");
const epoch2 = utf8("fedcba9876543210fedcba9876543210");
const epoch3 = utf8("aabbccddeeff00112233445566778899");

const SentWraps = z.array(
  z.strictObject({ epoch: WireInt, recipientId: WireId, recipientGeneration: WireInt, sealed: PgByteaHex }),
);

type Pending = { groupId: string; userId: string; generation: number };
type Members = { mine: Generated; old: Generated; theirs: Generated; third: Generated };

const REPLACEMENT_PENDING: Pending[] = [{ groupId: G1, userId: OTHER, generation: 2 }];
const THIRD_PENDING: Pending = { groupId: G1, userId: THIRD, generation: 1 };

function serveKeyring(input: { accounts: unknown[]; currentEpoch: number; pending: Pending[]; proofs: unknown[] }): void {
  respondWith({
    get_account_keys: () => input.accounts,
    get_my_keyring_state: () => ({
      groups: [{ groupId: G1, currentEpoch: input.currentEpoch, rotationRequiredAt: null }],
      wraps: [],
      pending: input.pending,
      epochs: input.proofs,
    }),
    get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, currentEpoch: input.currentEpoch, epochs: input.proofs }),
  });
}

function serveReplacement(
  { mine, old, theirs, third }: Members,
  input: { currentEpoch: number; pending: Pending[]; proofs: unknown[] },
): void {
  serveKeyring({
    accounts: [
      keyRow({ userId: ME, generation: 1, keys: mine }),
      keyRow({ userId: OTHER, generation: 1, keys: old, superseded: true }),
      keyRow({ userId: OTHER, generation: 2, keys: theirs }),
      keyRow({ userId: THIRD, generation: 1, keys: third }),
    ],
    ...input,
  });
}

async function proofsFor(mine: Generated, epochs: { epoch: number; raw: Uint8Array }[]) {
  for (const { epoch, raw } of epochs) await saveEpochKey({ ownerId: ME, groupId: G1, epoch, raw });
  return Promise.all(
    epochs.map(({ epoch, raw }) => signedProofRow(mine, { groupId: G1, epoch, creatorId: ME, raw })),
  );
}

async function replacedMember(mine: Generated) {
  const old = await makeKeys();
  const theirs = await makeKeys();
  const third = await makeKeys();
  const proofs = await proofsFor(mine, [
    { epoch: 1, raw: epoch1 },
    { epoch: 2, raw: epoch2 },
  ]);
  await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: old.identity.publicRaw });
  const members: Members = { mine, old, theirs, third };
  serveReplacement(members, { currentEpoch: 2, pending: REPLACEMENT_PENDING, proofs });
  return { ...members, proofs };
}

function releasedWraps(call: number): z.output<typeof SentWraps> {
  const args = vi.mocked(rpcVoid).mock.calls[call]?.[1];
  if (!args || !("p_wraps" in args)) throw new Error("fulfill_reshare call without p_wraps");
  const decoded = decodeWire(SentWraps, args.p_wraps);
  if (!decoded.ok) throw new Error("fulfill_reshare wraps do not match the wire shape");
  return decoded.value;
}

describe("keyring reshare release", () => {
  beforeEach(resetKeysTest);

  it("releases the group key to a member who replaced their account keys, without a tap", async () => {
    const { theirs } = await replacedMember(await useLocalAccount());

    await loadGroupKeys();

    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(rpcVoid).toHaveBeenCalledWith("fulfill_reshare", {
      p_group_id: G1,
      p_user_id: OTHER,
      p_generation: 2,
      p_wraps: expect.any(Array),
    });
    const wraps = releasedWraps(0);
    expect(wraps).toMatchObject([
      { epoch: 1, recipientId: OTHER, recipientGeneration: 2 },
      { epoch: 2, recipientId: OTHER, recipientGeneration: 2 },
    ]);
    const decryptionKey = await importDecryptionKey(theirs.encryption.privatePkcs8);
    for (const wrap of wraps) {
      const plaintext = await hpkeOpen({
        recipientKey: decryptionKey,
        recipientPublicRaw: theirs.encryption.publicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(G1, wrap.epoch, OTHER, 2),
        sealed: fromPgBytea(wrap.sealed),
      });
      expect(equalBytes(plaintext, wrap.epoch === 1 ? epoch1 : epoch2)).toBe(true);
    }
    const pin = await getPin(ME, OTHER);
    expect(pin?.generation).toBe(2);
    expect(pin && equalBytes(pin.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
  });

  it("does not resend a settled release, while a newly pending member is still released", async () => {
    const { proofs, ...members } = await replacedMember(await useLocalAccount());

    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    serveReplacement(members, { currentEpoch: 2, pending: [...REPLACEMENT_PENDING, THIRD_PENDING], proofs });
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });

    expect(rpcVoid).toHaveBeenNthCalledWith(2, "fulfill_reshare", expect.objectContaining({ p_user_id: THIRD }));
  });

  it("releases again to a member who left the pending list and came back", async () => {
    const { proofs, ...members } = await replacedMember(await useLocalAccount());
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    serveReplacement(members, { currentEpoch: 2, pending: [], proofs });
    await loadGroupKeys();
    serveReplacement(members, { currentEpoch: 2, pending: REPLACEMENT_PENDING, proofs });
    await loadGroupKeys();

    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });
  });

  it("releases again when the group moved to an epoch that left the member out", async () => {
    const { proofs, ...members } = await replacedMember(await useLocalAccount());
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    const rotated = await proofsFor(members.mine, [{ epoch: 3, raw: epoch3 }]);
    serveReplacement(members, { currentEpoch: 3, pending: REPLACEMENT_PENDING, proofs: [...proofs, ...rotated] });
    await loadGroupKeys();

    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(releasedWraps(1)).toMatchObject([{ epoch: 1 }, { epoch: 2 }, { epoch: 3 }]);
  });

  it("settles a release the server reports obsolete, without logging it", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { proofs, ...members } = await replacedMember(await useLocalAccount());
    vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("request_obsolete"));

    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    serveReplacement(members, { currentEpoch: 2, pending: [...REPLACEMENT_PENDING, THIRD_PENDING], proofs });
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });

    expect(rpcVoid).toHaveBeenNthCalledWith(2, "fulfill_reshare", expect.objectContaining({ p_user_id: THIRD }));
    expect(consoleError).not.toHaveBeenCalledWith("[keyring] releasing a group key failed:", expect.anything());
    consoleError.mockRestore();
  });

  it.each([
    ["the network", new RequestError("network")],
    ["an unrecognized server error", new RequestError("unknown")],
    ["an expired session token", new RequestError("unauthenticated")],
    ["an unexpected exception", new Error("boom")],
  ])("retries a release that failed on %s at the next sync", async (_cause, failure) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await replacedMember(await useLocalAccount());
    vi.mocked(rpcVoid).mockRejectedValueOnce(failure);

    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });

    expect(rpcVoid).toHaveBeenNthCalledWith(
      2,
      "fulfill_reshare",
      expect.objectContaining({ p_user_id: OTHER, p_generation: 2 }),
    );
    consoleError.mockRestore();
  });

  it("logs a release the server rejects and does not resend it", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { proofs, ...members } = await replacedMember(await useLocalAccount());
    vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("invalid_argument"));

    await loadGroupKeys();
    await vi.waitFor(
      () =>
        expect(consoleError).toHaveBeenCalledWith("[keyring] releasing a group key failed:", expect.any(RequestError)),
      { timeout: 5000 },
    );

    serveReplacement(members, { currentEpoch: 2, pending: [...REPLACEMENT_PENDING, THIRD_PENDING], proofs });
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });

    expect(rpcVoid).toHaveBeenNthCalledWith(2, "fulfill_reshare", expect.objectContaining({ p_user_id: THIRD }));
    consoleError.mockRestore();
  });

  it("retries a release the server rejected as incomplete once the group rotates", async () => {
    const { proofs, ...members } = await replacedMember(await useLocalAccount());
    vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("incomplete_wraps"));

    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });

    const rotated = await proofsFor(members.mine, [{ epoch: 3, raw: epoch3 }]);
    serveReplacement(members, { currentEpoch: 3, pending: REPLACEMENT_PENDING, proofs: [...proofs, ...rotated] });
    await loadGroupKeys();
    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2), { timeout: 5000 });

    expect(releasedWraps(1)).toMatchObject([{ epoch: 1 }, { epoch: 2 }, { epoch: 3 }]);
  });

  it("never releases to a key that differs from the one pinned for the same generation", async () => {
    const mine = await useLocalAccount();
    const pinned = await makeKeys();
    const substitute = await makeKeys();
    const third = await makeKeys();
    const proofs = await proofsFor(mine, [{ epoch: 1, raw: epoch1 }]);
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: pinned.identity.publicRaw });
    serveKeyring({
      accounts: [
        keyRow({ userId: ME, generation: 1, keys: mine }),
        keyRow({ userId: OTHER, generation: 1, keys: substitute }),
        keyRow({ userId: THIRD, generation: 1, keys: third }),
      ],
      currentEpoch: 1,
      pending: [{ groupId: G1, userId: OTHER, generation: 1 }, THIRD_PENDING],
      proofs,
    });

    await loadGroupKeys();

    await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(rpcVoid).toHaveBeenCalledWith("fulfill_reshare", expect.objectContaining({ p_user_id: THIRD }));
    const pin = await getPin(ME, OTHER);
    expect(pin && equalBytes(pin.identityPublicRaw, pinned.identity.publicRaw)).toBe(true);
  });
});
