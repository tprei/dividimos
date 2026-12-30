import { keySession } from "@/keys/application/key-session";
import { useKeyStore } from "@/keys/application/keys-store";
import { directoryPaused, fetchDirectoryRows, keystoreOwnerId } from "@/keys/application/trusted-keys";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { loadEpochKeyBytes } from "@/keys/infrastructure/epoch-key-storage";
import { type EpochProof, verifyEpochProof } from "@/keys/infrastructure/epoch-proof";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { getVerificationPin, setVerificationPin } from "@/keys/infrastructure/key-pin-storage";
import { decodeGroupKeyringState } from "@/keys/infrastructure/keyring-wire";
import type { KeyringEpochKey } from "@/keys/infrastructure/labels";
import { deriveWebPushPreviewKey } from "@/keys/infrastructure/preview-key";
import { rpc } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { fromPgBytea, equalBytes } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

export function cachedEpochKey(id: string, session: Session): CryptoKey | null | undefined {
  const cached = keySession.epochKeyCache.get(id);
  return cached?.session === session ? cached.key : undefined;
}

export function cachedPreviewKey(id: string, session: Session): CryptoKey | null {
  const cached = keySession.epochKeyCache.get(id);
  return cached?.session === session ? cached.previewKey : null;
}

export async function recordEpochKey(
  groupId: string,
  epoch: number,
  session: Session,
  raw: Uint8Array | null,
): Promise<CryptoKey | null> {
  const id = `${groupId}:${epoch}`;
  if (!session.isCurrent() || cachedEpochKey(id, session) === null) return null;
  const key = raw === null ? null : await importAeadKey(raw);
  const previewKey = raw === null ? null : await deriveWebPushPreviewKey({ epochKeyRaw: raw, groupId, epoch });
  if (!session.isCurrent() || cachedEpochKey(id, session) === null) return null;
  const opened = key !== null && !cachedEpochKey(id, session);
  keySession.epochKeyCache.set(id, { session, key, previewKey });
  if (opened) useKeyStore.getState().countOpenedEpoch();
  return key;
}

export function epochsThrough(epoch: number): number[] {
  return Array.from({ length: epoch }, (_, index) => index + 1);
}

/** The creators of these proofs whose key is not pinned on this device, so only the directory can give it. */
export async function unpinnedCreatorIds(ownerId: string, proofs: readonly EpochProof[]): Promise<string[]> {
  const creators = new Map(proofs.map((proof) => [`${proof.creatorId}:${proof.creatorGeneration}`, proof]));
  const unpinned = new Set<string>();
  for (const { creatorId, creatorGeneration } of creators.values()) {
    if ((await getVerificationPin(ownerId, creatorId, creatorGeneration)) === null) unpinned.add(creatorId);
  }
  return [...unpinned];
}

/** `creatorRows` may leave out a creator whose key is pinned: the pin is what the proof has to verify under. */
export async function verifyProof(input: {
  proof: EpochProof | undefined;
  raw: Uint8Array;
  creatorRows: readonly DirectoryKeyRow[];
  session: Session;
  ownerId: string;
}): Promise<boolean> {
  const { proof, raw, creatorRows, session } = input;
  if (!session.isCurrent()) return false;
  if (!proof) return false;
  const row = creatorRows.find(
    (candidate) => candidate.userId === proof.creatorId && candidate.generation === proof.creatorGeneration,
  );
  const listed = row === undefined ? null : fromPgBytea(row.identityPublicKey);
  const pinned = await getVerificationPin(input.ownerId, proof.creatorId, proof.creatorGeneration);
  if (pinned && listed && !equalBytes(pinned.identityPublicRaw, listed)) return false;
  const identityPublicRaw = pinned?.identityPublicRaw ?? listed;
  if (identityPublicRaw?.length !== 32) return false;
  const verified = await verifyEpochProof({ proof, raw, identityPublicRaw });
  if (!session.isCurrent()) return false;
  if (verified && !pinned) {
    await setVerificationPin(input.ownerId, {
      userId: proof.creatorId,
      generation: proof.creatorGeneration,
      identityPublicRaw,
    });
  }
  return verified && session.isCurrent();
}

export async function readGroupProofs(groupId: string): Promise<EpochProof[] | null> {
  const { epochs } = await rpc("get_group_keyring_state", { p_group_id: groupId }, decodeGroupKeyringState);
  return epochs.every((proof) => proof.groupId === groupId) ? epochs : null;
}

export function knownCurrentEpoch(groupId: string): number | undefined {
  return keySession.currentEpochs.get(groupId);
}

type VerifiedEpochBytes = { status: "missing" } | { status: "rejected" } | { status: "verified"; raw: Uint8Array };

async function verifiedEpochBytes(
  groupId: string,
  epoch: number,
  session: Session,
  ownerId: string,
): Promise<VerifiedEpochBytes> {
  const raw = await loadEpochKeyBytes({ ownerId, groupId, epoch });
  if (!raw || !session.isCurrent()) return { status: "missing" };
  if (directoryPaused()) throw new RequestError("keys_rate_limited");
  const proofs = await readGroupProofs(groupId);
  if (proofs === null) return { status: "rejected" };
  if (!session.isCurrent()) return { status: "missing" };
  const proof = proofs.find((candidate) => candidate.epoch === epoch);
  const creatorRows = proof ? await fetchDirectoryRows(await unpinnedCreatorIds(ownerId, [proof])) : [];
  const verified = await verifyProof({ proof, raw, creatorRows, session, ownerId });
  return verified ? { status: "verified", raw } : { status: "rejected" };
}

export async function epochKey(groupId: string, epoch: number): Promise<CryptoKey | null> {
  const session = currentSession();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) return null;
  const id = `${groupId}:${epoch}`;
  const cached = cachedEpochKey(id, session);
  if (cached !== undefined) return cached;
  // A sync under way opens every epoch this account holds, so it answers before one group is asked for on its own.
  const sync = keySession.keyringFlight;
  if (sync?.session === session) {
    await sync.run;
    const synced = cachedEpochKey(id, session);
    if (synced !== undefined) return synced;
  }
  const result = await verifiedEpochBytes(groupId, epoch, session, ownerId);
  if (result.status === "missing") return null;
  return recordEpochKey(groupId, epoch, session, result.status === "verified" ? result.raw : null);
}

export function pushPreviewEpochKey(groupId: string, epoch: number): CryptoKey | null {
  if (keystoreOwnerId() === null) return null;
  return cachedPreviewKey(`${groupId}:${epoch}`, currentSession());
}

export async function storedEpochsForUse(groupId: string, epochs: number[]): Promise<KeyringEpochKey[]> {
  const session = currentSession();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new RequestError("group_locked");
  let evidence: { proofs: EpochProof[] | null; creatorRows: DirectoryKeyRow[] } | undefined;
  const stored: KeyringEpochKey[] = [];
  for (const epoch of epochs) {
    const id = `${groupId}:${epoch}`;
    const raw = await loadEpochKeyBytes({ ownerId, groupId, epoch });
    const cached = cachedEpochKey(id, session);
    if (!raw || cached === null || !session.isCurrent()) throw new RequestError("group_locked");
    if (cached === undefined) {
      if (!evidence) {
        const proofs = await readGroupProofs(groupId);
        const creatorRows = proofs
          ? await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))])
          : [];
        evidence = { proofs, creatorRows };
      }
      const { proofs, creatorRows } = evidence;
      const proof = proofs?.find((candidate) => candidate.epoch === epoch);
      const verified = proofs !== null && (await verifyProof({ proof, raw, creatorRows, session, ownerId }));
      if (!(await recordEpochKey(groupId, epoch, session, verified ? raw : null)))
        throw new RequestError("group_locked");
    }
    stored.push({ epoch, key: raw });
  }
  return stored;
}
