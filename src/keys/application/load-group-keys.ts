import { type EpochProof, verifyEpochProof } from "@/keys/infrastructure/epoch-proof";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { hpkeOpen, hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { getVerificationPin, loadEpochKeyBytes, saveEpochKey, setVerificationPin } from "@/keys/infrastructure/key-storage";
import { KEYRING_WRAP_INFO, keyringWrapAad, type KeyringEpochKey } from "@/keys/infrastructure/labels";
import { deriveWebPushPreviewKey } from "@/keys/infrastructure/preview-key";
import { forgetClaimTokensSealedBefore } from "@/keys/infrastructure/claim-link-storage";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { grantWebPushPreviewConsent, hasWebPushPreviewConsent, revokeWebPushPreviewConsent, webPushPermissionGranted } from "@/keys/infrastructure/preview-consent";
import { closeWebPushPreviewSession, replaceWebPushPreviewKeys, type WebPushPreviewKeyEntry } from "@/keys/infrastructure/preview-key-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode, logSyncFailure } from "@/shared/kernel/request-error";
import { decodeGroupKeyringState, decodeMyKeyringState } from "@/keys/infrastructure/keyring-wire";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import {
  directoryPaused,
  fetchDirectoryRows,
  fetchDirectoryRowsOrDefer,
  identitiesFor,
  keystoreOwnerId,
  type TrustedKey,
} from "@/keys/application/trusted-keys";
import { keySession, type KeyringFlight } from "./key-session";

export type WrapInput = {
  epoch: number;
  recipientId: string;
  recipientGeneration: number;
  sealed: string;
};

export function cachedEpochKey(id: string, auth: number): CryptoKey | null | undefined {
  const cached = keySession.epochKeyCache.get(id);
  return cached?.generation === auth ? cached.key : undefined;
}

function cachedPreviewKey(id: string, auth: number): CryptoKey | null {
  const cached = keySession.epochKeyCache.get(id);
  return cached?.generation === auth ? cached.previewKey : null;
}

export async function recordEpochKey(
  groupId: string,
  epoch: number,
  auth: number,
  raw: Uint8Array | null,
): Promise<CryptoKey | null> {
  const id = `${groupId}:${epoch}`;
  if (getAuthGeneration() !== auth || cachedEpochKey(id, auth) === null) return null;
  const key = raw === null ? null : await importAeadKey(raw);
  const previewKey = raw === null ? null : await deriveWebPushPreviewKey({ epochKeyRaw: raw, groupId, epoch });
  if (getAuthGeneration() !== auth || cachedEpochKey(id, auth) === null) return null;
  const opened = key !== null && !cachedEpochKey(id, auth);
  keySession.epochKeyCache.set(id, { generation: auth, key, previewKey });
  if (opened) useKeyStore.getState().countOpenedEpoch();
  return key;
}

export function epochsThrough(epoch: number): number[] {
  return Array.from({ length: epoch }, (_, index) => index + 1);
}

export async function verifyProof(input: {
  proof: EpochProof | undefined;
  raw: Uint8Array;
  creatorRows: readonly DirectoryKeyRow[];
  auth: number;
  ownerId: string;
}): Promise<boolean> {
  const { proof, raw, creatorRows, auth } = input;
  if (getAuthGeneration() !== auth) return false;
  if (!proof) return false;
  const row = creatorRows.find(
    (candidate) => candidate.userId === proof.creatorId && candidate.generation === proof.creatorGeneration,
  );
  if (!row) return false;
  const identityPublicRaw = fromPgBytea(row.identityPublicKey);
  if (identityPublicRaw.length !== 32) return false;
  const pinned = await getVerificationPin(input.ownerId, proof.creatorId, proof.creatorGeneration);
  if (pinned && !equalBytes(pinned.identityPublicRaw, identityPublicRaw)) return false;
  const verified = await verifyEpochProof({ proof, raw, identityPublicRaw });
  if (getAuthGeneration() !== auth) return false;
  if (verified && !pinned) {
    await setVerificationPin(input.ownerId, {
      userId: proof.creatorId,
      generation: proof.creatorGeneration,
      identityPublicRaw,
    });
  }
  return verified && getAuthGeneration() === auth;
}

export async function readGroupProofs(groupId: string): Promise<EpochProof[] | null> {
  const { epochs } = await rpc("get_group_keyring_state", { p_group_id: groupId }, decodeGroupKeyringState);
  return epochs.every((proof) => proof.groupId === groupId) ? epochs : null;
}

let rateLimitedGroupIds = new Set<string>();

export async function loadGroupKeys(): Promise<void> {
  const account = useKeyStore.getState().account;
  if (!account) return;
  const ownerId = account.userId;
  const auth = getAuthGeneration();
  const startedAt = ++keySession.keyringClock;
  const state = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  if (getAuthGeneration() !== auth) return;
  const proofs = state.epochs;
  const creatorIds = [...new Set(proofs.map((proof) => proof.creatorId))];
  const { rows: creatorRows, unreadUserIds } = await fetchDirectoryRowsOrDefer(creatorIds);
  if (getAuthGeneration() !== auth) return;
  const proofsByEpoch = new Map(proofs.map((proof) => [`${proof.groupId}:${proof.epoch}`, proof]));
  const serverGroups = new Set(state.groups.map((group) => group.groupId));
  for (const groupId of [...keySession.currentEpochs.keys()]) {
    if (serverGroups.has(groupId)) continue;
    if ((keySession.localEpochStamps.get(groupId) ?? 0) > startedAt) continue;
    keySession.currentEpochs.delete(groupId);
  }
  // An epoch this device committed after the read started is newer than the read.
  const freshGroups = state.groups.filter((group) => (keySession.localEpochStamps.get(group.groupId) ?? 0) < startedAt);
  for (const group of freshGroups) {
    keySession.currentEpochs.set(group.groupId, group.currentEpoch);
  }
  forgetClaimTokensSealedBefore(new Map(freshGroups.map((group) => [group.groupId, group.currentEpoch])));
  useKeyStore.getState().setGroupEpochs(Object.fromEntries(keySession.currentEpochs));
  const verifiedWraps = new Set<string>();
  for (const wrap of state.wraps) {
    if (getAuthGeneration() !== auth) return;
    const id = `${wrap.groupId}:${wrap.epoch}`;
    if (cachedEpochKey(id, auth) === null) continue;
    try {
      const raw = await hpkeOpen({
        recipientKey: account.decryptionKey,
        recipientPublicRaw: account.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(wrap.groupId, wrap.epoch, account.userId, account.generation),
        sealed: fromPgBytea(wrap.sealed),
      });
      if (!await verifyProof({ proof: proofsByEpoch.get(id), raw, creatorRows, auth, ownerId })) continue;
      if (getAuthGeneration() !== auth) return;
      if (cachedEpochKey(id, auth) === null) continue;
      await saveEpochKey({ ownerId, groupId: wrap.groupId, epoch: wrap.epoch, raw });
      if (await recordEpochKey(wrap.groupId, wrap.epoch, auth, raw)) verifiedWraps.add(id);
    } catch {
      // A wrap sealed for another generation or tampered en route is unusable; the group stays locked.
    }
  }
  if (getAuthGeneration() !== auth) return;
  const lockedGroupIds: string[] = [];
  const rateLimitedGroups = new Set<string>();
  for (const group of freshGroups) {
    if (getAuthGeneration() !== auth) return;
    const epoch = group.currentEpoch;
    const id = `${group.groupId}:${epoch}`;
    const proof = proofsByEpoch.get(id);
    if (proof && unreadUserIds.has(proof.creatorId)) {
      if (cachedEpochKey(id, auth)) continue;
      rateLimitedGroups.add(group.groupId);
      lockedGroupIds.push(group.groupId);
      continue;
    }
    if (verifiedWraps.has(id) && cachedEpochKey(id, auth)) continue;
    if (cachedEpochKey(id, auth) !== null) {
      const raw = await loadEpochKeyBytes({ ownerId, groupId: group.groupId, epoch });
      if (raw && await verifyProof({ proof, raw, creatorRows, auth, ownerId })) {
        if (await recordEpochKey(group.groupId, epoch, auth, raw)) continue;
      } else if (raw) {
        await recordEpochKey(group.groupId, epoch, auth, null);
      }
    }
    lockedGroupIds.push(group.groupId);
  }
  const rotationRequiredGroupIds = freshGroups
    .filter((group) => group.rotationRequiredAt !== null)
    .map((group) => group.groupId);
  if (getAuthGeneration() !== auth) return;
  rateLimitedGroupIds = rateLimitedGroups;
  const store = useKeyStore.getState();
  store.setLockedGroupIds(lockedGroupIds);
  store.setRotationRequiredGroupIds(rotationRequiredGroupIds);
  for (const groupId of Object.keys(store.rotationBlockers)) {
    if (!rotationRequiredGroupIds.includes(groupId)) store.setRotationBlocker(groupId, null);
  }
  await publishWebPushPreviewKeys().catch((error: unknown) => {
    logSyncFailure("[keys] web push preview publish failed:", error);
  });
  if (getAuthGeneration() !== auth || startedAt < keySession.publishedReshareClock) return;
  keySession.publishedReshareClock = startedAt;
  const pendingKeys = new Set(state.pending.map(releaseKeyOf));
  for (const key of keySession.settledReleases) {
    if (!pendingKeys.has(key)) keySession.settledReleases.delete(key);
  }
  void releasePendingReshares({ pending: state.pending, auth, lockedGroupIds }).catch((error: unknown) => {
    logSyncFailure("[keyring] releasing group keys failed:", error);
  });
}

/**
 * Runs one keyring sync for a burst of `keyring` broadcasts: at most one sync
 * in flight and one more for whatever arrived during it, never one per event.
 * Resolves once no request is left waiting. A flight belongs to one auth
 * generation; a request after an account change starts a new one.
 */
export function requestGroupKeys(): Promise<void> {
  const auth = getAuthGeneration();
  if (keySession.keyringFlight?.auth === auth) {
    keySession.keyringFlight.queued = true;
    return keySession.keyringFlight.run;
  }
  const flight: KeyringFlight = { auth, queued: true, run: Promise.resolve() };
  keySession.keyringFlight = flight;
  flight.run = drainKeyringSyncs(flight);
  return flight.run;
}

async function drainKeyringSyncs(flight: KeyringFlight): Promise<void> {
  while (flight.queued && keySession.keyringFlight === flight) {
    flight.queued = false;
    await loadGroupKeys().catch((error: unknown) => {
      logSyncFailure("[keyring] a sync after a keyring broadcast failed:", error);
    });
  }
  if (keySession.keyringFlight === flight) keySession.keyringFlight = null;
}

export async function currentEpochKey(groupId: string): Promise<{ epoch: number; key: CryptoKey }> {
  const epoch = keySession.currentEpochs.get(groupId);
  if (epoch === undefined) throw new RequestError("group_locked");
  const key = await epochKey(groupId, epoch);
  if (!key) throw new RequestError(rateLimitedGroupIds.has(groupId) ? "keys_rate_limited" : "group_locked");
  return { epoch, key };
}

export function knownCurrentEpoch(groupId: string): number | undefined {
  return keySession.currentEpochs.get(groupId);
}

type VerifiedEpochBytes =
  | { status: "missing" }
  | { status: "rejected" }
  | { status: "verified"; raw: Uint8Array };

async function verifiedEpochBytes(
  groupId: string,
  epoch: number,
  auth: number,
  ownerId: string,
): Promise<VerifiedEpochBytes> {
  const raw = await loadEpochKeyBytes({ ownerId, groupId, epoch });
  if (!raw || getAuthGeneration() !== auth) return { status: "missing" };
  if (directoryPaused()) throw new RequestError("keys_rate_limited");
  const proofs = await readGroupProofs(groupId);
  if (proofs === null) return { status: "rejected" };
  if (getAuthGeneration() !== auth) return { status: "missing" };
  const proof = proofs.find((candidate) => candidate.epoch === epoch);
  const creatorRows = proof ? await fetchDirectoryRows([proof.creatorId]) : [];
  const verified = await verifyProof({ proof, raw, creatorRows, auth, ownerId });
  return verified ? { status: "verified", raw } : { status: "rejected" };
}

export async function epochKey(groupId: string, epoch: number): Promise<CryptoKey | null> {
  const auth = getAuthGeneration();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) return null;
  const id = `${groupId}:${epoch}`;
  const cached = cachedEpochKey(id, auth);
  if (cached !== undefined) return cached;
  const result = await verifiedEpochBytes(groupId, epoch, auth, ownerId);
  if (result.status === "missing") return null;
  return recordEpochKey(groupId, epoch, auth, result.status === "verified" ? result.raw : null);
}

export function pushPreviewEpochKey(groupId: string, epoch: number): CryptoKey | null {
  if (keystoreOwnerId() === null) return null;
  return cachedPreviewKey(`${groupId}:${epoch}`, getAuthGeneration());
}

const FINAL_REFUSALS: Partial<Record<RequestErrorCode, true>> = {
  request_obsolete: true,
  invalid_operation: true,
  invalid_argument: true,
  not_a_member: true,
};

type PendingRelease = { groupId: string; userId: string; generation: number };
type GroupKeyRelease = PendingRelease & { recipient: TrustedKey; epoch: number };

function releaseKeyOf({ groupId, userId, generation }: PendingRelease): string {
  return `${groupId}:${keySession.currentEpochs.get(groupId)}:${userId}:${generation}`;
}

function releaseIsOpen(key: string): boolean {
  return !keySession.releasesInFlight.has(key) && !keySession.settledReleases.has(key);
}

async function releasePendingReshares(input: {
  pending: readonly PendingRelease[];
  auth: number;
  lockedGroupIds: readonly string[];
}): Promise<void> {
  const { auth, lockedGroupIds } = input;
  const candidates = input.pending.filter(
    (entry) =>
      !lockedGroupIds.includes(entry.groupId) &&
      keySession.currentEpochs.has(entry.groupId) &&
      releaseIsOpen(releaseKeyOf(entry)),
  );
  if (candidates.length === 0) return;
  const identities = await identitiesFor([...new Set(candidates.map((entry) => entry.userId))]);
  if (getAuthGeneration() !== auth) return;
  for (const entry of candidates) {
    const recipient = identities.get(entry.userId);
    const epoch = keySession.currentEpochs.get(entry.groupId);
    if (!recipient || recipient.generation !== entry.generation || epoch === undefined) continue;
    if (!releaseIsOpen(releaseKeyOf(entry))) continue;
    await releaseGroupKey({ ...entry, recipient, epoch, auth });
    if (getAuthGeneration() !== auth) return;
  }
}

export async function sendGroupKeys({ groupId, userId, generation, recipient, epoch }: GroupKeyRelease): Promise<void> {
  const auth = getAuthGeneration();
  const wraps = await wrapEpochsFor({ groupId, recipient, epochs: epochsThrough(epoch) });
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  await rpcVoid("fulfill_reshare", {
    p_group_id: groupId,
    p_user_id: userId,
    p_generation: generation,
    p_wraps: wraps,
  });
}

async function releaseGroupKey(input: GroupKeyRelease & { auth: number }): Promise<void> {
  const { auth } = input;
  const key = releaseKeyOf(input);
  const owner = Symbol(key);
  keySession.releasesInFlight.set(key, owner);
  try {
    await sendGroupKeys(input);
    if (getAuthGeneration() === auth) keySession.settledReleases.add(key);
  } catch (error) {
    if (getAuthGeneration() !== auth) return;
    if (error instanceof RequestError && FINAL_REFUSALS[error.code]) keySession.settledReleases.add(key);
    if (error instanceof RequestError && error.code === "request_obsolete") return;
    logSyncFailure("[keyring] releasing a group key failed:", error);
  } finally {
    if (keySession.releasesInFlight.get(key) === owner) keySession.releasesInFlight.delete(key);
  }
}

export async function storedEpochsForUse(groupId: string, epochs: number[]): Promise<KeyringEpochKey[]> {
  const auth = getAuthGeneration();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new RequestError("group_locked");
  let evidence: { proofs: EpochProof[] | null; creatorRows: DirectoryKeyRow[] } | undefined;
  const stored: KeyringEpochKey[] = [];
  for (const epoch of epochs) {
    const id = `${groupId}:${epoch}`;
    const raw = await loadEpochKeyBytes({ ownerId, groupId, epoch });
    const cached = cachedEpochKey(id, auth);
    if (!raw || cached === null || getAuthGeneration() !== auth) throw new RequestError("group_locked");
    if (cached === undefined) {
      if (!evidence) {
        const proofs = await readGroupProofs(groupId);
        const creatorRows = proofs ? await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]) : [];
        evidence = { proofs, creatorRows };
      }
      const { proofs, creatorRows } = evidence;
      const proof = proofs?.find((candidate) => candidate.epoch === epoch);
      const verified = proofs !== null && await verifyProof({ proof, raw, creatorRows, auth, ownerId });
      if (!await recordEpochKey(groupId, epoch, auth, verified ? raw : null)) throw new RequestError("group_locked");
    }
    stored.push({ epoch, key: raw });
  }
  return stored;
}

export async function wrapEpochsFor(input: {
  groupId: string;
  recipient: TrustedKey;
  epochs: number[];
}): Promise<WrapInput[]> {
  return sealEpochWraps(input.groupId, input.recipient, await storedEpochsForUse(input.groupId, input.epochs));
}

export async function sealEpochWraps(
  groupId: string,
  recipient: Pick<TrustedKey, "userId" | "generation" | "encryptionPublicRaw">,
  epochs: KeyringEpochKey[],
): Promise<WrapInput[]> {
  const wraps: WrapInput[] = [];
  for (const { epoch, key } of epochs) {
    const sealed = await hpkeSeal({
      recipientPublicRaw: recipient.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(groupId, epoch, recipient.userId, recipient.generation),
      plaintext: key,
    });
    wraps.push({
      epoch,
      recipientId: recipient.userId,
      recipientGeneration: recipient.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

export async function commitEpoch(input: {
  groupId: string;
  epoch: number;
  raw: Uint8Array;
  auth: number;
  ownerId: string;
}): Promise<void> {
  if (getAuthGeneration() !== input.auth) return;
  await saveEpochKey({ ownerId: input.ownerId, groupId: input.groupId, epoch: input.epoch, raw: input.raw });
  if (getAuthGeneration() !== input.auth) return;
  await recordEpochKey(input.groupId, input.epoch, input.auth, input.raw);
  if (getAuthGeneration() !== input.auth) return;
  keySession.currentEpochs.set(input.groupId, input.epoch);
  keySession.localEpochStamps.set(input.groupId, ++keySession.keyringClock);
  useKeyStore.getState().setGroupEpochs({ ...useKeyStore.getState().groupEpochs, [input.groupId]: input.epoch });
  await publishWebPushPreviewKeys().catch((error: unknown) => {
    logSyncFailure("[keys] web push preview publish failed:", error);
  });
}

// Keys may remain on this device only while the choice holds, so a failed removal restores the choice.
export async function withdrawWebPushPreview(userId: string): Promise<void> {
  revokeWebPushPreviewConsent(userId);
  try {
    await closeWebPushPreviewSession({ namespace: getSupabaseStorageNamespace(), userId });
  } catch (error) {
    grantWebPushPreviewConsent(userId);
    throw error;
  }
}

// No await between the consent check and the store write: a concurrent withdrawal cannot interleave.
export async function publishWebPushPreviewKeys(): Promise<void> {
  const ownerId = keystoreOwnerId();
  if (ownerId === null || !hasWebPushPreviewConsent(ownerId)) return;
  if (!webPushPermissionGranted()) {
    // Revoked browser permission ends the choice; the worker refuses these keys without permission anyway.
    await withdrawWebPushPreview(ownerId);
    return;
  }
  const auth = getAuthGeneration();
  const keys: WebPushPreviewKeyEntry[] = [];
  for (const [groupId, epoch] of keySession.currentEpochs) {
    const key = cachedPreviewKey(`${groupId}:${epoch}`, auth);
    if (key !== null) keys.push({ groupId, epoch, key });
  }
  await replaceWebPushPreviewKeys({ namespace: getSupabaseStorageNamespace(), userId: ownerId, keys });
}
