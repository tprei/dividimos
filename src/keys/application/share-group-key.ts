import { openInviteKeyring, sealInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { loadEpochKeyBytes, saveEpochKey } from "../infrastructure/epoch-key-storage";
import type { KeyringEpochKey } from "@/keys/infrastructure/labels";
import { RequestError } from "@/shared/kernel/request-error";
import { fetchDirectoryRows, identitiesFor } from "./trusted-keys";
import { keySession } from "./key-session";
import { loadGroupKeys } from "./load-group-keys";
import { sealEpochWraps, wrapEpochsFor, type WrapInput } from "./wrap-epochs";
import {
  storedEpochsForUse,
  cachedEpochKey,
  epochsThrough,
  readGroupProofs,
  recordEpochKey,
  verifyProof,
} from "./epoch-keys";
import { unlockedAccount, uploadSelfWraps } from "./unlock-account";
import { currentSession } from "@/shared/backend/session";

/** Wraps every epoch this device holds for a group to the invitee's trusted key. */
export async function inviteeWraps(input: { groupId: string; inviteeId: string }): Promise<WrapInput[]> {
  const session = currentSession();
  await unlockedAccount();
  if (!keySession.currentEpochs.has(input.groupId)) await loadGroupKeys();
  session.assertCurrent();
  const currentEpoch = keySession.currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new RequestError("keyring_required");
  const recipient = (await identitiesFor([input.inviteeId])).get(input.inviteeId);
  if (recipient === undefined) throw new RequestError("recipient_has_no_keys");
  if (recipient === null) throw new RequestError("identity_changed");
  return wrapEpochsFor({ groupId: input.groupId, recipient, epochs: epochsThrough(currentEpoch) });
}

/**
 * Seals every epoch of a group under a link key, a fresh one unless given,
 * synced first so the link never carries an epoch the group has moved past.
 */
export async function inviteLinkKeyring(
  groupId: string,
  linkKey?: Uint8Array,
): Promise<{ linkKey: Uint8Array; sealed: Uint8Array; epoch: number }> {
  const session = currentSession();
  await unlockedAccount();
  await loadGroupKeys();
  session.assertCurrent();
  const currentEpoch = keySession.currentEpochs.get(groupId);
  if (currentEpoch === undefined) throw new RequestError("keyring_required");
  const epochs = await storedEpochsForUse(groupId, epochsThrough(currentEpoch));
  session.assertCurrent();
  return { ...(await sealInviteKeyring(groupId, epochs, linkKey)), epoch: currentEpoch };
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
  const session = currentSession();
  const isCurrent = () => session.isCurrent() && input.isCurrent?.() !== false;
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
    if (cachedEpochKey(id, session) === null) continue;
    const proof = proofs.find((candidate) => candidate.epoch === epoch && candidate.groupId === input.groupId);
    if (!(await verifyProof({ proof, raw: key, creatorRows, session, ownerId }))) continue;
    if (!isCurrent()) return;
    if (cachedEpochKey(id, session) === null) continue;
    await saveEpochKey({ ownerId, groupId: input.groupId, epoch, raw: key });
    await recordEpochKey(input.groupId, epoch, session, key);
    admitted.push({ epoch, key });
  }
  if (!isCurrent() || admitted.length === 0) return;
  const wraps = await sealEpochWraps(input.groupId, account, admitted);
  if (!isCurrent()) return;
  await uploadSelfWraps(account, session, input.groupId, wraps);
}
