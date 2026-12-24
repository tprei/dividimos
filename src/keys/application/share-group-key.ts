import { openInviteKeyring, sealInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { loadEpochKeyBytes, saveEpochKey } from "@/keys/infrastructure/key-storage";
import type { KeyringEpochKey } from "@/keys/infrastructure/labels";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { fetchDirectoryRows, identitiesFor } from "./trusted-keys";
import { keySession } from "./key-session";
import {
  cachedEpochKey,
  epochsThrough,
  readGroupProofs,
  recordEpochKey,
  sealEpochWraps,
  storedEpochsForUse,
  loadGroupKeys,
  verifyProof,
  wrapEpochsFor,
  type WrapInput,
} from "./load-group-keys";
import { unlockedAccount, uploadSelfWraps } from "./unlock-account";

/** Wraps every epoch this device holds for a group to the invitee's trusted key. */
export async function inviteeWraps(input: { groupId: string; inviteeId: string }): Promise<WrapInput[]> {
  const auth = getAuthGeneration();
  await unlockedAccount();
  if (!keySession.currentEpochs.has(input.groupId)) await loadGroupKeys();
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  const currentEpoch = keySession.currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new RequestError("keyring_required");
  const recipient = (await identitiesFor([input.inviteeId])).get(input.inviteeId);
  if (recipient === undefined) throw new RequestError("recipient_has_no_keys");
  if (recipient === null) throw new RequestError("identity_changed");
  return wrapEpochsFor({ groupId: input.groupId, recipient, epochs: epochsThrough(currentEpoch) });
}

/**
 * Seals every epoch of a group under a fresh link key, synced first so the
 * link never carries an epoch the group has moved past.
 */
export async function inviteLinkKeyring(
  groupId: string,
): Promise<{ linkKey: Uint8Array; sealed: Uint8Array; epoch: number }> {
  const auth = getAuthGeneration();
  await unlockedAccount();
  await loadGroupKeys();
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  const currentEpoch = keySession.currentEpochs.get(groupId);
  if (currentEpoch === undefined) throw new RequestError("keyring_required");
  const epochs = await storedEpochsForUse(groupId, epochsThrough(currentEpoch));
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  return { ...(await sealInviteKeyring(groupId, epochs)), epoch: currentEpoch };
}

/**
 * Keeps the epoch keys an invite link carried and uploads this account's own
 * wraps for them, so the joiner's other devices open the group without
 * waiting for a member to release it. The keyring must cover exactly the
 * group's epochs 1..`currentEpoch` as the server reports them; a key this
 * device already holds is never replaced.
 */
export async function adoptInviteKeyring(input: {
  groupId: string;
  currentEpoch: number;
  linkKey: Uint8Array;
  sealed: Uint8Array;
  isCurrent?: () => boolean;
}): Promise<void> {
  return adoptGroupKeyring(input, () => openInviteKeyring(input.groupId, input.linkKey, input.sealed));
}

export async function adoptGroupKeyring(
  input: { groupId: string; currentEpoch: number; isCurrent?: () => boolean },
  open: () => Promise<KeyringEpochKey[]>,
): Promise<void> {
  const auth = getAuthGeneration();
  const isCurrent = () => getAuthGeneration() === auth && input.isCurrent?.() !== false;
  const account = await unlockedAccount();
  const ownerId = account.userId;
  if (!isCurrent()) return;
  const epochs = await open();
  if (!isCurrent()) return;
  if (epochs.length !== input.currentEpoch || epochs.some(({ epoch }, index) => epoch !== index + 1)) {
    throw new RequestError("stale_epoch");
  }
  const missing: KeyringEpochKey[] = [];
  for (const entry of epochs) {
    if (!(await loadEpochKeyBytes({ ownerId, groupId: input.groupId, epoch: entry.epoch }))) missing.push(entry);
  }
  if (!isCurrent() || missing.length === 0) return;
  const proofs = await readGroupProofs(input.groupId);
  if (proofs === null || !isCurrent()) return;
  const creatorRows = await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]);
  const admitted: KeyringEpochKey[] = [];
  for (const { epoch, key } of missing) {
    const id = `${input.groupId}:${epoch}`;
    if (cachedEpochKey(id, auth) === null) continue;
    const proof = proofs.find((candidate) => candidate.epoch === epoch && candidate.groupId === input.groupId);
    if (!await verifyProof({ proof, raw: key, creatorRows, auth, ownerId })) continue;
    if (!isCurrent()) return;
    if (cachedEpochKey(id, auth) === null) continue;
    await saveEpochKey({ ownerId, groupId: input.groupId, epoch, raw: key });
    await recordEpochKey(input.groupId, epoch, auth, key);
    admitted.push({ epoch, key });
  }
  if (!isCurrent() || admitted.length === 0) return;
  const wraps = await sealEpochWraps(input.groupId, account, admitted);
  if (!isCurrent()) return;
  await uploadSelfWraps(account, auth, input.groupId, wraps);
}
