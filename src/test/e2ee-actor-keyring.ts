import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { makeEpochProof, verifyEpochProof, type EpochProof } from "@/keys/infrastructure/epoch-proof";
import { hpkeOpen, hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { KEYRING_WRAP_INFO, keyringWrapAad, type KeyringEpochKey } from "@/keys/infrastructure/labels";
import { RequestError } from "@/shared/kernel/request-error";
import type { WrapInput } from "@/keys/application/wrap-epochs";
import { decodeMyKeyringState } from "@/keys/infrastructure/keyring-wire";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import { actorRpcValue, type ActorAccount, type ActorSession } from "./e2ee-actor-rpc";

export type ActorPublicKey = {
  userId: string;
  generation: number;
  encryptionPublicRaw: Uint8Array;
};

/** `rotate_group_epoch` arguments: a prepared keyring and the epoch the caller believes is current. */
export function rotationArgs(
  groupId: string,
  expectedEpoch: number,
  { wraps, proof }: { wraps: readonly WrapInput[]; proof: EpochProof },
) {
  return { p_group_id: groupId, p_expected_epoch: expectedEpoch, p_wraps: [...wraps], ...epochProofArgs(proof) };
}

type EpochKey = { raw: Uint8Array; key: CryptoKey };
const epochSlot = (groupId: string, epoch: number) => `${groupId}:${epoch}`;
const authorSlot = (userId: string, generation: number) => `${userId}:${generation}`;

export async function sealActorWraps(input: {
  groupId: string;
  recipients: readonly ActorPublicKey[];
  epochs: readonly KeyringEpochKey[];
}): Promise<WrapInput[]> {
  return Promise.all(
    input.recipients.flatMap((recipient) =>
      input.epochs.map(async ({ epoch, key }) => ({
        epoch,
        recipientId: recipient.userId,
        recipientGeneration: recipient.generation,
        sealed: toPgBytea(
          await hpkeSeal({
            recipientPublicRaw: recipient.encryptionPublicRaw,
            info: utf8(KEYRING_WRAP_INFO),
            aad: keyringWrapAad(input.groupId, epoch, recipient.userId, recipient.generation),
            plaintext: key,
          }),
        ),
      })),
    ),
  );
}

export function epochProofArgs(proof: EpochProof) {
  return {
    p_commitment: toPgBytea(proof.commitment),
    p_signature: toPgBytea(proof.signature),
    p_creator_generation: proof.creatorGeneration,
  };
}

export function createActorKeyring({ client, userId }: ActorSession, account: ActorAccount) {
  const pins = new Map([[authorSlot(userId, account.generation), account.identityPublicRaw]]);
  const epochs = new Map<string, Map<number, EpochKey>>();
  const rejected = new Set<string>();
  let currentEpochs = new Map<string, number>();
  let inFlight: Promise<void> | undefined;

  async function directory(userIds: readonly string[]) {
    const ids = [...new Set(userIds)];
    return (
      await Promise.all(
        Array.from({ length: Math.ceil(ids.length / 100) }, async (_, chunk) =>
          actorRpcValue(
            await client.rpc("get_account_keys", { p_user_ids: ids.slice(chunk * 100, (chunk + 1) * 100) }),
            decodeDirectoryKeyRows,
          ),
        ),
      )
    ).flat();
  }

  async function resolveAuthors(userIds: readonly string[]) {
    const rows = await directory(userIds);
    const observed = new Map<string, Uint8Array>();
    for (const row of rows) {
      const slot = authorSlot(row.userId, row.generation);
      const raw = fromPgBytea(row.identityPublicKey);
      const held = pins.get(slot);
      if (held !== undefined && !equalBytes(held, raw)) continue;
      if (held === undefined) pins.set(slot, raw);
      observed.set(slot, held ?? raw);
    }
    return (userId: string, generation: number) => observed.get(authorSlot(userId, generation)) ?? null;
  }

  async function proofVerifier(proofs: EpochProof[]) {
    const authorKey = await resolveAuthors(proofs.map(({ creatorId }) => creatorId));
    const byEpoch = new Map(proofs.map((proof) => [epochSlot(proof.groupId, proof.epoch), proof]));
    return async (groupId: string, { epoch, key }: KeyringEpochKey) => {
      const slot = epochSlot(groupId, epoch);
      if (rejected.has(slot)) return false;
      const proof = byEpoch.get(slot);
      const identityPublicRaw = proof && authorKey(proof.creatorId, proof.creatorGeneration);
      if (proof && identityPublicRaw && (await verifyEpochProof({ proof, raw: key, identityPublicRaw }))) return true;
      rejected.add(slot);
      return false;
    };
  }

  async function sync() {
    const state = actorRpcValue(await client.rpc("get_my_keyring_state"), decodeMyKeyringState);
    const verify = await proofVerifier(state.epochs);
    const groups = new Map(state.groups.map((group) => [group.groupId, group.currentEpoch]));
    for (const [groupId, ring] of epochs) {
      if (!groups.has(groupId)) {
        epochs.delete(groupId);
        continue;
      }
      for (const [epoch, { raw }] of ring) await verify(groupId, { epoch, key: raw });
    }
    for (const { groupId, epoch, sealed } of state.wraps) {
      const current = groups.get(groupId);
      if (current === undefined || epoch > current) throw new RequestError("invalid_wire");
      if (epochs.get(groupId)?.has(epoch) || rejected.has(epochSlot(groupId, epoch))) continue;
      const raw = await hpkeOpen({
        recipientKey: account.decryptionKey,
        recipientPublicRaw: account.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(groupId, epoch, userId, account.generation),
        sealed: fromPgBytea(sealed),
      }).catch(() => null);
      if (raw === null || !(await verify(groupId, { epoch, key: raw }))) continue;
      const ring = epochs.get(groupId) ?? new Map<number, EpochKey>();
      ring.set(epoch, { raw, key: await importAeadKey(raw) });
      epochs.set(groupId, ring);
    }
    currentEpochs = groups;
  }

  const epochKey = async (groupId: string, epoch: number) =>
    rejected.has(epochSlot(groupId, epoch)) ? null : (epochs.get(groupId)?.get(epoch)?.key ?? null);

  function current(groupId: string) {
    const epoch = currentEpochs.get(groupId);
    const ring = epochs.get(groupId);
    const key = epoch === undefined ? undefined : ring?.get(epoch)?.key;
    if (
      epoch === undefined ||
      key === undefined ||
      (ring && [...ring.keys()].some((n) => rejected.has(epochSlot(groupId, n))))
    ) {
      throw new RequestError("group_locked");
    }
    return { epoch, key };
  }

  function allEpochs(groupId: string): KeyringEpochKey[] {
    const { epoch: currentEpoch } = current(groupId);
    return Array.from({ length: currentEpoch }, (_, index) => {
      const epoch = index + 1;
      const stored = epochs.get(groupId)?.get(epoch);
      if (!stored) throw new RequestError("group_locked");
      return { epoch, key: stored.raw };
    });
  }

  async function mint(input: { groupId: string; epoch: number; recipients: readonly ActorPublicKey[] }) {
    const { groupId, epoch, recipients } = input;
    const raw = generateSymmetricKeyBytes();
    const [proof, wraps] = await Promise.all([
      makeEpochProof({
        groupId,
        epoch,
        creatorId: userId,
        creatorGeneration: account.generation,
        raw,
        signingKey: account.signingKey,
      }),
      sealActorWraps({ groupId, recipients, epochs: [{ epoch, key: raw }] }),
    ]);
    return { proof, wraps, raw };
  }

  return {
    directory,
    resolveAuthors,
    proofVerifier,
    epochKey,
    current,
    allEpochs,
    mint,
    async sync() {
      if (inFlight) await inFlight;
      return (inFlight ??= sync().finally(() => {
        inFlight = undefined;
      }));
    },
  };
}
