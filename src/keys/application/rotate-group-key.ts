import { type EpochProof, makeEpochProof } from "@/keys/infrastructure/epoch-proof";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { KEYRING_WRAP_INFO, keyringPayloadBytes, keyringWrapAad } from "@/keys/infrastructure/labels";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { forgetClaimTokensSealedBefore } from "@/keys/infrastructure/claim-link-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { retryOnIncompleteWraps } from "./retry-incomplete-wraps";
import { decodeGroupKeyringState } from "@/keys/infrastructure/keyring-wire";
import { identitiesFor, type TrustedKey } from "./trusted-keys";
import { keySession } from "./key-session";
import { unlockedAccount } from "@/keys/application/unlock-account";
import {
  commitEpoch,
  epochsThrough,
  sendGroupKeys,
  storedEpochsForUse,
  loadGroupKeys,
  type WrapInput,
} from "@/keys/application/load-group-keys";

export type RotationBlocker = { code: "identity_changed" | "recipient_has_no_keys"; memberId: string | null };

class MemberKeyError extends RequestError {
  readonly memberId: string;

  constructor(code: "identity_changed" | "recipient_has_no_keys", memberId: string) {
    super(code);
    this.memberId = memberId;
  }
}

export async function keyringWrapsForMembers(input: {
  account: UnlockedAccount;
  groupId: string;
  epoch: number;
  raw: Uint8Array;
  memberIds: string[];
}): Promise<WrapInput[]> {
  const { account, groupId, epoch, raw } = input;
  const others = [...new Set(input.memberIds)].filter((memberId) => memberId !== account.userId);
  const identities = await identitiesFor(others);
  const wraps: WrapInput[] = [];
  for (const memberId of input.memberIds) {
    let recipient: Pick<TrustedKey, "generation" | "encryptionPublicRaw">;
    if (memberId === account.userId) {
      recipient = account;
    } else {
      const trusted = identities.get(memberId);
      if (trusted === undefined) throw new MemberKeyError("recipient_has_no_keys", memberId);
      if (trusted === null) throw new MemberKeyError("identity_changed", memberId);
      recipient = trusted;
    }
    const sealed = await hpkeSeal({
      recipientPublicRaw: recipient.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(groupId, epoch, memberId, recipient.generation),
      plaintext: raw,
    });
    wraps.push({
      epoch,
      recipientId: memberId,
      recipientGeneration: recipient.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

export type PendingGroupKeyring = {
  groupId: string;
  wraps: WrapInput[];
  proof: EpochProof;
  encryptionKey: () => Promise<CryptoKey>;
  sealKeyring: (input: { key: CryptoKey; aad: Uint8Array }) => Promise<Uint8Array>;
  commit: () => Promise<void>;
};

/**
 * Mints the epoch-1 key for a group this device is about to create and wraps
 * it for every member (the creator included). `commit` stores the key locally
 * and must run only after the server accepted the group with these wraps.
 */
export async function newGroupKeyring(input: {
  groupId: string;
  memberIds: string[];
}): Promise<PendingGroupKeyring> {
  const auth = getAuthGeneration();
  const account = await unlockedAccount();
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  const ownerId = account.userId;
  const raw = generateSymmetricKeyBytes();
  const memberIds = [...new Set([account.userId, ...input.memberIds])];
  const wraps = await keyringWrapsForMembers({ account, groupId: input.groupId, epoch: 1, raw, memberIds });
  const proof = await makeEpochProof({
    groupId: input.groupId,
    epoch: 1,
    creatorId: account.userId,
    creatorGeneration: account.generation,
    raw,
    signingKey: account.signingKey,
  });
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  return {
    groupId: input.groupId,
    wraps,
    proof,
    encryptionKey: () => importAeadKey(raw),
    sealKeyring: ({ key, aad }) => aeadSeal(key, keyringPayloadBytes(input.groupId, [{ epoch: 1, key: raw }]), aad),
    commit: () => commitEpoch({ groupId: input.groupId, epoch: 1, raw, auth, ownerId }),
  };
}

function clearRotationFlag(groupId: string): void {
  const store = useKeyStore.getState();
  store.setRotationBlocker(groupId, null);
  store.setRotationRequiredGroupIds(store.rotationRequiredGroupIds.filter((flagged) => flagged !== groupId));
}

export function rotationBlockerOf(error: unknown): RotationBlocker | null {
  if (!(error instanceof RequestError)) return null;
  if (error.code !== "identity_changed" && error.code !== "recipient_has_no_keys") return null;
  return { code: error.code, memberId: error instanceof MemberKeyError ? error.memberId : null };
}

/**
 * Mints the next epoch for a group a departure flagged and wraps it for every
 * member still in it. Resolves true when this device rotated. Otherwise the
 * local keyring is brought up to the server's epoch where this account can
 * read it; an invited account cannot rotate and waits for a member. A refusal
 * the group screen can explain is kept as the group's blocker while the group
 * stays flagged, and still rejects so a waiting write fails with it.
 */
export function rotateGroupIfRequired(groupId: string): Promise<boolean> {
  const auth = getAuthGeneration();
  const key = `${auth}:${groupId}`;
  const running = keySession.rotations.get(key);
  if (running) return running;
  const rotation = rotateGroupOnce(groupId, auth)
    .catch((error: unknown) => {
      const blocker = rotationBlockerOf(error);
      const store = useKeyStore.getState();
      if (blocker && getAuthGeneration() === auth && store.rotationRequiredGroupIds.includes(groupId)) {
        store.setRotationBlocker(groupId, blocker);
      }
      throw error;
    })
    .finally(() => keySession.rotations.delete(key));
  keySession.rotations.set(key, rotation);
  return rotation;
}

async function rotateGroupOnce(groupId: string, auth: number): Promise<boolean> {
  const account = await unlockedAccount();
  if (getAuthGeneration() !== auth) return false;
  try {
    // Someone joined or was invited between the state read and the rotation.
    return await retryOnIncompleteWraps(() =>
      rotateFromGroupState({ groupId, account, auth, ownerId: account.userId }),
    );
  } catch (error) {
    // A session change ends an incomplete_wraps rotation quietly, as rotateFromGroupState does.
    if (getAuthGeneration() !== auth && error instanceof RequestError && error.code === "incomplete_wraps") return false;
    throw error;
  }
}

async function releaseBeforeRotation(input: {
  groupId: string;
  epoch: number;
  pending: { userId: string; generation: number }[];
  auth: number;
}): Promise<void> {
  const { groupId, epoch, pending, auth } = input;
  const identities = await identitiesFor(pending.map(({ userId }) => userId));
  for (const { userId, generation } of pending) {
    if (getAuthGeneration() !== auth) return;
    const recipient = identities.get(userId);
    if (!recipient) continue;
    if (recipient.generation !== generation) throw new RequestError("incomplete_wraps");
    await sendGroupKeys({ groupId, userId, generation, recipient, epoch }).catch((error: unknown) => {
      const answered = error instanceof RequestError
        && (error.code === "request_obsolete" || error.code === "invalid_operation");
      if (!answered) throw error;
    });
  }
}

async function rotateFromGroupState(input: {
  groupId: string;
  account: UnlockedAccount;
  auth: number;
  ownerId: string;
}): Promise<boolean> {
  const { groupId, account, auth, ownerId } = input;
  const state = await rpc("get_group_keyring_state", { p_group_id: groupId }, decodeGroupKeyringState);
  if (getAuthGeneration() !== auth || state.currentEpoch === null) return false;
  if (state.rotationRequiredAt === null) {
    clearRotationFlag(groupId);
    if (keySession.currentEpochs.get(groupId) !== state.currentEpoch) await loadGroupKeys();
    return false;
  }
  const self = state.members.find((member) => member.userId === account.userId);
  if (self?.status !== "accepted") return false;
  if (self.generation !== account.generation) throw new RequestError("stale_account_key");
  const historyElsewhere = state.members.some(
    (member) => member.userId !== account.userId && member.status === "accepted",
  );
  if (historyElsewhere) await storedEpochsForUse(groupId, epochsThrough(state.currentEpoch));
  if (getAuthGeneration() !== auth) return false;
  await releaseBeforeRotation({ groupId, epoch: state.currentEpoch, pending: state.pending, auth });
  if (getAuthGeneration() !== auth) return false;
  const epoch = state.currentEpoch + 1;
  const raw = generateSymmetricKeyBytes();
  const memberIds = state.members.map((member) => member.userId);
  const wraps = await keyringWrapsForMembers({ account, groupId, epoch, raw, memberIds });
  const generations = new Map(state.members.map((member) => [member.userId, member.generation]));
  if (wraps.some((wrap) => generations.get(wrap.recipientId) !== wrap.recipientGeneration)) {
    throw new RequestError("incomplete_wraps");
  }
  const proof = await makeEpochProof({
    groupId,
    epoch,
    creatorId: account.userId,
    creatorGeneration: account.generation,
    raw,
    signingKey: account.signingKey,
  });
  if (getAuthGeneration() !== auth) return false;
  try {
    await rpcVoid("rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: state.currentEpoch,
      p_wraps: wraps,
      p_commitment: toPgBytea(proof.commitment),
      p_signature: toPgBytea(proof.signature),
      p_creator_generation: proof.creatorGeneration,
    });
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "stale_epoch") throw error;
    if (getAuthGeneration() !== auth) return false;
    useKeyStore.getState().setRotationBlocker(groupId, null);
    await loadGroupKeys();
    return false;
  }
  await commitEpoch({ groupId, epoch, raw, auth, ownerId });
  if (getAuthGeneration() !== auth) return true;
  forgetClaimTokensSealedBefore(new Map([[groupId, epoch]]));
  clearRotationFlag(groupId);
  return true;
}

/**
 * Runs a keyed write once more after the server refused the epoch it was
 * sealed under: a flagged group moves to a new epoch first, a stale one
 * syncs the epoch another member minted.
 */
export async function withCurrentEpoch<T>(groupId: string, write: () => Promise<T>): Promise<T> {
  const auth = getAuthGeneration();
  try {
    return await write();
  } catch (error) {
    if (getAuthGeneration() !== auth || !(error instanceof RequestError)) throw error;
    if (error.code === "epoch_rotation_required") await rotateGroupIfRequired(groupId);
    else if (error.code === "stale_epoch") await loadGroupKeys();
    else throw error;
    if (getAuthGeneration() !== auth) throw error;
    return write();
  }
}
