import { fromPgBytea, utf8 } from "@/shared/kernel/bytes";
import { hpkeOpen } from "@/keys/infrastructure/key-wrapping";
import { loadEpochKeyBytes, saveEpochKey } from "../infrastructure/epoch-key-storage";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { forgetClaimTokensSealedBefore } from "@/keys/infrastructure/claim-link-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc } from "@/shared/backend/rpc";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";
import { decodeMyKeyringState } from "@/keys/infrastructure/keyring-wire";
import { fetchDirectoryRowsOrDefer } from "./trusted-keys";
import { keySession, type KeyringFlight } from "./key-session";
import { currentSession, type Session } from "@/shared/backend/session";
import { cachedEpochKey, epochKey, recordEpochKey, verifyProof } from "@/keys/application/epoch-keys";
import { publishWebPushPreviewKeys } from "@/keys/application/push-preview-keys";
import { forgetAnsweredReleases, releasePendingReshares } from "@/keys/application/reshare-group-key";

let rateLimitedGroupIds = new Set<string>();

export async function loadGroupKeys(): Promise<void> {
  const account = useKeyStore.getState().account;
  if (!account) return;
  const ownerId = account.userId;
  const session = currentSession();
  const startedAt = ++keySession.keyringClock;
  const state = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  if (!session.isCurrent()) return;
  const proofs = state.epochs;
  const creatorIds = [...new Set(proofs.map((proof) => proof.creatorId))];
  const { rows: creatorRows, unreadUserIds } = await fetchDirectoryRowsOrDefer(creatorIds);
  if (!session.isCurrent()) return;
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
    if (!session.isCurrent()) return;
    const id = `${wrap.groupId}:${wrap.epoch}`;
    if (cachedEpochKey(id, session) === null) continue;
    try {
      const raw = await hpkeOpen({
        recipientKey: account.decryptionKey,
        recipientPublicRaw: account.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(wrap.groupId, wrap.epoch, account.userId, account.generation),
        sealed: fromPgBytea(wrap.sealed),
      });
      if (!await verifyProof({ proof: proofsByEpoch.get(id), raw, creatorRows, session, ownerId })) continue;
      if (!session.isCurrent()) return;
      if (cachedEpochKey(id, session) === null) continue;
      await saveEpochKey({ ownerId, groupId: wrap.groupId, epoch: wrap.epoch, raw });
      if (await recordEpochKey(wrap.groupId, wrap.epoch, session, raw)) verifiedWraps.add(id);
    } catch {
      // A wrap sealed for another generation or tampered en route is unusable; the group stays locked.
    }
  }
  if (!session.isCurrent()) return;
  const lockedGroupIds: string[] = [];
  const rateLimitedGroups = new Set<string>();
  for (const group of freshGroups) {
    if (!session.isCurrent()) return;
    const epoch = group.currentEpoch;
    const id = `${group.groupId}:${epoch}`;
    const proof = proofsByEpoch.get(id);
    if (proof && unreadUserIds.has(proof.creatorId)) {
      if (cachedEpochKey(id, session)) continue;
      rateLimitedGroups.add(group.groupId);
      lockedGroupIds.push(group.groupId);
      continue;
    }
    if (verifiedWraps.has(id) && cachedEpochKey(id, session)) continue;
    if (cachedEpochKey(id, session) !== null) {
      const raw = await loadEpochKeyBytes({ ownerId, groupId: group.groupId, epoch });
      if (raw && await verifyProof({ proof, raw, creatorRows, session, ownerId })) {
        if (await recordEpochKey(group.groupId, epoch, session, raw)) continue;
      } else if (raw) {
        await recordEpochKey(group.groupId, epoch, session, null);
      }
    }
    lockedGroupIds.push(group.groupId);
  }
  const rotationRequiredGroupIds = freshGroups
    .filter((group) => group.rotationRequiredAt !== null)
    .map((group) => group.groupId);
  if (!session.isCurrent()) return;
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
  if (!session.isCurrent() || startedAt < keySession.publishedReshareClock) return;
  keySession.publishedReshareClock = startedAt;
  forgetAnsweredReleases(state.pending);
  void releasePendingReshares({ pending: state.pending, session, lockedGroupIds }).catch((error: unknown) => {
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
  const session = currentSession();
  if (keySession.keyringFlight?.session === session) {
    keySession.keyringFlight.queued = true;
    return keySession.keyringFlight.run;
  }
  const flight: KeyringFlight = { session, queued: true, run: Promise.resolve() };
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

export async function commitEpoch(input: {
  groupId: string;
  epoch: number;
  raw: Uint8Array;
  session: Session;
  ownerId: string;
}): Promise<void> {
  if (!input.session.isCurrent()) return;
  await saveEpochKey({ ownerId: input.ownerId, groupId: input.groupId, epoch: input.epoch, raw: input.raw });
  if (!input.session.isCurrent()) return;
  await recordEpochKey(input.groupId, input.epoch, input.session, input.raw);
  if (!input.session.isCurrent()) return;
  keySession.currentEpochs.set(input.groupId, input.epoch);
  keySession.localEpochStamps.set(input.groupId, ++keySession.keyringClock);
  useKeyStore.getState().setGroupEpochs({ ...useKeyStore.getState().groupEpochs, [input.groupId]: input.epoch });
  await publishWebPushPreviewKeys().catch((error: unknown) => {
    logSyncFailure("[keys] web push preview publish failed:", error);
  });
}
