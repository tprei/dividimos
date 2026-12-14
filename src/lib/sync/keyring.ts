import { type EpochProof, verifyEpochProof } from "@/lib/e2ee/epoch-proof";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { importAeadKey } from "@/lib/e2ee/aead";
import { hpkeOpen, hpkeSeal } from "@/lib/e2ee/hpke";
import { advancePin, getPin, getVerificationPin, loadEpochKeyBytes, saveEpochKey, setVerificationPin } from "@/lib/e2ee/keystore";
import { KEYRING_WRAP_INFO, keyringWrapAad, type KeyringEpochKey } from "@/lib/e2ee/labels";
import { deriveWebPushPreviewKey } from "@/lib/e2ee/web-push-preview";
import { forgetClaimTokensSealedBefore } from "@/lib/claim-token-cache";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { grantWebPushPreviewConsent, hasWebPushPreviewConsent, revokeWebPushPreviewConsent, webPushPermissionGranted } from "@/lib/push/web-push-preview-consent";
import { closeWebPushPreviewSession, replaceWebPushPreviewKeys, type WebPushPreviewKeyEntry } from "@/lib/push/web-push-preview-store";
import { type ReshareTarget, reshareKey, useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, rpc, rpcVoid } from "./client";
import { LedgerError, logSyncFailure } from "./errors";
import { retryOnIncompleteWraps } from "./incomplete-wraps";
import { decodeGroupKeyringState, decodeMyKeyringState } from "./keyring-wire";
import type { DirectoryKeyRow } from "./key-directory-wire";
import { directoryPaused, endorsedRow, fetchDirectoryRows, fetchDirectoryRowsOrDefer, identityViews, keystoreOwnerId, trustedKeyOf, type IdentityView, type TrustedKey } from "./key-directory";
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
  keySession.epochKeyCache.set(id, { generation: auth, key, previewKey });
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

export async function syncKeyrings(): Promise<void> {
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
  if (startedAt < keySession.publishedReshareClock) return;
  keySession.publishedReshareClock = startedAt;
  resetReshareMemory(auth);
  const pendingReshares: Record<string, { userId: string; generation: number }[]> = {};
  for (const entry of state.pending) {
    (pendingReshares[entry.groupId] ??= []).push({
      userId: entry.userId,
      generation: entry.generation,
    });
    rememberReshareApproval(entry);
  }
  useKeyStore.getState().setPendingReshares(pendingReshares);
  reconcileReshareActions(new Set(state.pending.map((entry) => reshareKey(entry))));
}

/**
 * Runs one keyring sync for a burst of `keyring` broadcasts: at most one sync
 * in flight and one more for whatever arrived during it, never one per event.
 * Resolves once no request is left waiting. A flight belongs to one auth
 * generation; a request after an account change starts a new one.
 */
export function requestKeyringSync(): Promise<void> {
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
    await syncKeyrings().catch((error: unknown) => {
      logSyncFailure("[keyring] a sync after a keyring broadcast failed:", error);
    });
  }
  if (keySession.keyringFlight === flight) keySession.keyringFlight = null;
}

export async function currentEpochKey(groupId: string): Promise<{ epoch: number; key: CryptoKey }> {
  const epoch = keySession.currentEpochs.get(groupId);
  if (epoch === undefined) throw new LedgerError("group_locked");
  const key = await epochKey(groupId, epoch);
  if (!key) throw new LedgerError(rateLimitedGroupIds.has(groupId) ? "keys_rate_limited" : "group_locked");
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
  if (directoryPaused()) throw new LedgerError("keys_rate_limited");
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

export async function refreshKeyringIdentities(userIds: string[]): Promise<Map<string, IdentityView>> {
  const auth = getAuthGeneration();
  resetReshareMemory(auth);
  const ownerId = useKeyStore.getState().account?.userId ?? null;
  if (ownerId === null) return new Map();
  const others = [...new Set(userIds.filter((userId) => userId !== ownerId))];
  if (others.length === 0) return new Map();
  const rows = await fetchDirectoryRows(others);
  if (getAuthGeneration() !== auth) return new Map();
  for (const userId of others) refreshedIdentities.delete(userId);
  for (const row of rows) {
    if (row.supersededAt === null) refreshedIdentities.set(row.userId, row);
  }
  for (const [groupId, pending] of Object.entries(useKeyStore.getState().pendingReshares)) {
    for (const entry of pending) rememberReshareApproval({ groupId, ...entry });
  }
  return identityViews({ unique: others, serverRows: rows, auth, ownerId, purpose: "refresh" });
}

// A done release survives the reconciliation that first confirms its absence and clears on the next one.
const absentDone = new Set<string>();
const approvedIdentities = new Map<string, Uint8Array>();
const refreshedIdentities = new Map<string, DirectoryKeyRow>();
const releaseOwners = new Map<string, symbol>();
let reshareAuth: number | undefined;

function resetReshareMemory(auth: number): void {
  if (reshareAuth === auth) return;
  reshareAuth = auth;
  absentDone.clear();
  approvedIdentities.clear();
  refreshedIdentities.clear();
  for (const key of releaseOwners.keys()) useKeyStore.getState().clearReshareAction(key);
  releaseOwners.clear();
}

function rememberReshareApproval(input: ReshareTarget): void {
  const row = refreshedIdentities.get(input.userId);
  if (row?.generation !== input.generation) return;
  const key = reshareKey(input);
  // Another surface's refresh must not replace the bytes already offered for this request.
  if (!approvedIdentities.has(key)) approvedIdentities.set(key, fromPgBytea(row.identityPublicKey));
}

export function approvedIdentityOf(key: string): Uint8Array | null {
  resetReshareMemory(getAuthGeneration());
  return approvedIdentities.get(key) ?? null;
}

function reconcileReshareActions(pendingKeys: ReadonlySet<string>): void {
  const { reshareActions, clearReshareAction } = useKeyStore.getState();
  for (const key of approvedIdentities.keys()) {
    if (!pendingKeys.has(key) && reshareActions[key] !== "busy") approvedIdentities.delete(key);
  }
  for (const key of absentDone) {
    if (reshareActions[key] !== "done") absentDone.delete(key);
  }
  for (const [key, action] of Object.entries(reshareActions)) {
    if (action === "busy" || pendingKeys.has(key)) continue;
    if (action === "done" && !absentDone.has(key)) {
      absentDone.add(key);
      continue;
    }
    absentDone.delete(key);
    clearReshareAction(key);
  }
}

type ReleaseInput = ReshareTarget & { approvedIdentity: Uint8Array | null };
type ReleaseOutcome = "released" | "obsolete" | "stale" | "failed" | "refused";

export async function releaseReshare(input: ReleaseInput): Promise<void> {
  const auth = getAuthGeneration();
  resetReshareMemory(auth);
  const key = reshareKey(input);
  const current = useKeyStore.getState().reshareActions[key];
  if (current === "busy" || current === "done") return;
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new LedgerError("account_locked");
  const owner = Symbol(key);
  releaseOwners.set(key, owner);
  useKeyStore.getState().setReshareAction(key, "busy");
  const outcome = await retryOnIncompleteWraps(
    () => fulfillReshare(input, auth, ownerId),
    syncKeyrings,
  ).catch((error: unknown): ReleaseOutcome => {
    if (getAuthGeneration() !== auth) return "stale";
    logSyncFailure("[keyring] releasing a reshare failed:", error);
    return "failed";
  });
  const currentAuth = getAuthGeneration();
  if (currentAuth !== auth) {
    resetReshareMemory(currentAuth);
    return;
  }
  if (outcome === "released") settleRelease(key, owner, "done");
  else if (outcome === "failed" || outcome === "refused") settleRelease(key, owner, "error");
  else settleRelease(key, owner, null);
  if (outcome === "released" || outcome === "obsolete") await requestKeyringSync();
}

async function fulfillReshare(input: ReleaseInput, auth: number, ownerId: string): Promise<ReleaseOutcome> {
  const currentEpoch = keySession.currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new LedgerError("group_locked");
  const rows = await fetchDirectoryRows([input.userId]);
  if (getAuthGeneration() !== auth) return "stale";
  const pin = await getPin(ownerId, input.userId);
  if (getAuthGeneration() !== auth) return "stale";
  if (pin && input.generation < pin.generation) return "obsolete";
  const active = rows.find((row) => row.userId === input.userId && row.supersededAt === null);
  const trusted = pin && active ? await endorsedRow(rows.filter((row) => row.userId === input.userId), pin) : null;
  if (getAuthGeneration() !== auth) return "stale";
  let recipient: TrustedKey;
  if (trusted?.generation === input.generation) {
    recipient = trustedKeyOf(trusted);
  } else {
    if (!active || active.generation > input.generation) return "obsolete";
    if (active.generation !== input.generation || !input.approvedIdentity) return "refused";
    recipient = trustedKeyOf(active);
    if (
      (pin?.generation === input.generation && !equalBytes(pin.identityPublicRaw, recipient.identityPublicRaw)) ||
      !equalBytes(input.approvedIdentity, recipient.identityPublicRaw)
    ) {
      return "refused";
    }
  }
  const wraps = await wrapEpochsFor({ groupId: input.groupId, recipient, epochs: epochsThrough(currentEpoch) });
  if (getAuthGeneration() !== auth) return "stale";
  try {
    await rpcVoid("fulfill_reshare", {
      p_group_id: input.groupId,
      p_user_id: input.userId,
      p_generation: input.generation,
      p_wraps: wraps,
    });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "request_obsolete") return "obsolete";
    throw error;
  }
  if (getAuthGeneration() !== auth) return "stale";
  const advance = await advancePin(ownerId, recipient);
  if (getAuthGeneration() !== auth) return "stale";
  if (advance === "refused") {
    console.error("[keyring] pin changed while releasing a reshare");
    return "refused";
  }
  return "released";
}

function settleRelease(key: string, owner: symbol, next: "done" | "error" | null): void {
  if (releaseOwners.get(key) !== owner) return;
  releaseOwners.delete(key);
  const store = useKeyStore.getState();
  if (next === null) store.clearReshareAction(key);
  else store.setReshareAction(key, next);
}

export async function storedEpochsForUse(groupId: string, epochs: number[]): Promise<KeyringEpochKey[]> {
  const auth = getAuthGeneration();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new LedgerError("group_locked");
  let evidence: { proofs: EpochProof[] | null; creatorRows: DirectoryKeyRow[] } | undefined;
  const stored: KeyringEpochKey[] = [];
  for (const epoch of epochs) {
    const id = `${groupId}:${epoch}`;
    const raw = await loadEpochKeyBytes({ ownerId, groupId, epoch });
    const cached = cachedEpochKey(id, auth);
    if (!raw || cached === null || getAuthGeneration() !== auth) throw new LedgerError("group_locked");
    if (cached === undefined) {
      if (!evidence) {
        const proofs = await readGroupProofs(groupId);
        const creatorRows = proofs ? await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]) : [];
        evidence = { proofs, creatorRows };
      }
      const { proofs, creatorRows } = evidence;
      const proof = proofs?.find((candidate) => candidate.epoch === epoch);
      const verified = proofs !== null && await verifyProof({ proof, raw, creatorRows, auth, ownerId });
      if (!await recordEpochKey(groupId, epoch, auth, verified ? raw : null)) throw new LedgerError("group_locked");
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
