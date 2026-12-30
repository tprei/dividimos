import { equalBytes } from "@/shared/kernel/bytes";
import { pixHint } from "@/settlements/infrastructure/pix-key-format";
import type { GroupPixCiphertext, PixVaultV1 } from "../domain/pix-key";
import { useAppStore, type AppState } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import {
  publishGroupPix,
  loadMyPix,
  loadMyPixCopies,
  saveMyPix,
  type OwnPixOutcome,
  type OwnPixSeal,
} from "./pix-keys";
import { RequestError, isAbandonedRequest, logSyncFailure, type RequestErrorCode } from "@/shared/kernel/request-error";
import { coalescedRead } from "@/store/read-status";
import { currentSession, type Session } from "@/shared/backend/session";
import { isAcceptedMember } from "@/groups/domain/membership";

const PIX_VAULT_SYNC_KEY = "pixVault";
const RETRY_DELAYS_MS = [60_000, 120_000, 300_000, 600_000];

type Shared = {
  session: Session;
  userId: string;
  seal: OwnPixSeal;
  epochs: Map<string, number>;
  /** The copies the groups already held, or null until this session has a reason to ask. A save leaves none. */
  held: ReadonlyMap<string, GroupPixCiphertext> | null;
};

type OpenedSeal = Omit<Shared, "epochs" | "held"> & { ticket: number };

type KeyringMark = { epoch: number | undefined; openedEpochs: number };

type GroupRefusal = KeyringMark & {
  code: RequestErrorCode;
  attempt: number;
  retryAt: number;
};

let shared: Shared | null = null;
let lastOpened: OpenedSeal | null = null;
let ownWrites: { session: Session; tail: Promise<unknown> } | null = null;
let ownReadDue = true;
let statusTicket = 0;
let refusals = new Map<string, GroupRefusal>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let attachedSyncs = 0;

/** Reads the own key and shares it with the groups, reading once more when the first read fails. */
export async function refreshOwnPix(): Promise<void> {
  try {
    await loadOwnPix();
  } catch (error) {
    ownReadDue = true;
    throw error;
  } finally {
    void runReconcile();
  }
}

/**
 * Reads the own key. Replacing the account keys leaves the stored copy sealed under the old ones,
 * so when that copy is the exact one this session opened before, its key is sealed again.
 */
export async function loadOwnPix(): Promise<void> {
  const me = useAppStore.getState().me;
  if (me === null) return;
  const session = currentSession();
  const ticket = ++statusTicket;
  const isCurrent = () => session.isCurrent() && statusTicket === ticket && useAppStore.getState().me?.id === me.id;

  if (useKeyStore.getState().account?.userId !== me.id) {
    shared = null;
    useAppStore.getState().setOwnPix({ kind: "locked" });
    return;
  }

  let outcome: OwnPixOutcome;
  try {
    const found = await loadMyPix();
    outcome =
      found.kind === "invalid" && pixOpenedFrom(found.ct, session, me.id) !== null
        ? await inOwnWriteOrder(session, () => resealOwnPix(session, me.id, found))
        : found;
  } catch (error) {
    if (isCurrent() && !isAbandonedRequest(error)) {
      const code = error instanceof RequestError ? error.code : "unknown";
      useAppStore.getState().setOwnPix({ kind: "error", code });
    }
    throw error;
  }
  if (outcome.kind === "ready") {
    const seal = { pix: outcome.pix, ct: outcome.ct };
    rememberOpened({ session, userId: me.id, seal, ticket });
    if (!isCurrent()) return;
    useAppStore.getState().setOwnPix({
      kind: "ready",
      type: outcome.pix.type,
      hint: outcome.hint,
    });
    adoptSeal(session, me.id, seal, null);
    return;
  }
  if (!isCurrent()) return;
  shared = null;
  useAppStore.getState().setOwnPix({ kind: outcome.kind });
}

function rememberOpened(opened: OpenedSeal): void {
  if (lastOpened?.session === opened.session && lastOpened.ticket > opened.ticket) return;
  lastOpened = opened;
}

function pixOpenedFrom(ct: Uint8Array, session: Session, userId: string): PixVaultV1 | null {
  if (lastOpened === null || lastOpened.session !== session || lastOpened.userId !== userId) return null;
  return equalBytes(lastOpened.seal.ct, ct) ? lastOpened.seal.pix : null;
}

function inOwnWriteOrder<T>(session: Session, write: () => Promise<T>): Promise<T> {
  const before = ownWrites?.session === session ? ownWrites.tail : Promise.resolve();
  const written = before.then(write);
  ownWrites = { session, tail: Promise.allSettled([written]) };
  return written;
}

function isPixChanged(error: unknown): boolean {
  return error instanceof RequestError && error.code === "pix_changed";
}

/**
 * Reads the stored copy again because a save may have replaced it while this write waited its turn.
 * One that another tab saves after that read stays: this only repeats a key that was already there.
 */
async function resealOwnPix(session: Session, userId: string, found: OwnPixOutcome): Promise<OwnPixOutcome> {
  const isOwner = () => session.isCurrent() && useKeyStore.getState().account?.userId === userId;
  if (!isOwner()) return found;
  const stored = await loadMyPix();
  if (!isOwner()) return found;
  if (stored.kind !== "invalid") return stored;
  const pix = pixOpenedFrom(stored.ct, session, userId);
  if (pix === null) return stored;
  try {
    return { kind: "ready", hint: pixHint(pix), ...(await saveMyPix(pix, stored.ct)) };
  } catch (error) {
    if (isPixChanged(error)) return loadMyPix();
    throw error;
  }
}

/** The copy the server held when this session last looked, or undefined when it has to be read. */
function lastSeenCopy(session: Session, userId: string): Uint8Array | null | undefined {
  if (useAppStore.getState().ownPix.kind === "missing") return null;
  return lastOpened?.session === session && lastOpened.userId === userId ? lastOpened.seal.ct : undefined;
}

/** The person typed this key, so it replaces whatever their account holds by now, also a copy this device never saw. */
async function saveTypedPix(session: Session, userId: string, pix: PixVaultV1): Promise<OwnPixSeal> {
  const seen = lastSeenCopy(session, userId);
  if (seen !== undefined) {
    try {
      return await saveMyPix(pix, seen);
    } catch (error) {
      if (!isPixChanged(error)) throw error;
    }
  }
  const stored = await loadMyPix();
  if (stored.kind === "locked") throw new RequestError("account_locked");
  return saveMyPix(pix, stored.kind === "missing" ? null : stored.ct);
}

export async function saveVaultProfilePix(expectedUserId: string, pix: PixVaultV1): Promise<void> {
  const session = currentSession();
  const isSignedIn = () => session.isCurrent() && useAppStore.getState().me?.id === expectedUserId;
  const seal = await inOwnWriteOrder(session, async () => {
    if (!isSignedIn()) throw new RequestError("unauthenticated");
    if (useKeyStore.getState().account?.userId !== expectedUserId) {
      throw new RequestError("account_locked");
    }
    return saveTypedPix(session, expectedUserId, pix);
  });
  if (!isSignedIn()) throw new RequestError("unauthenticated");
  statusTicket += 1;
  useAppStore.getState().setOwnPix({ kind: "ready", type: pix.type, hint: pixHint(pix) });
  rememberOpened({ session, userId: expectedUserId, seal, ticket: statusTicket });
  adoptSeal(session, expectedUserId, seal, new Map());
  ownReadDue = false;
  await runReconcile();
}

export function attachPixVaultSync(): () => void {
  attachedSyncs += 1;
  ownReadDue = true;
  void runReconcile();
  const detachApp = useAppStore.subscribe((state, previous) => {
    if (state.lastBootstrapAt !== previous.lastBootstrapAt) {
      ownReadDue = true;
      void runReconcile();
    } else if (state.groups !== previous.groups && gainedAcceptance(state, previous)) {
      void runReconcile();
    }
  });
  const detachKeys = useKeyStore.subscribe((state, previous) => {
    const unlocked = state.status === "ready" && (previous.status !== "ready" || state.userId !== previous.userId);
    if (unlocked) ownReadDue = true;
    const keyOpened = shared !== null && state.openedEpochs !== previous.openedEpochs;
    if (unlocked || keyOpened || state.groupEpochs !== previous.groupEpochs) void runReconcile();
  });
  return () => {
    detachApp();
    detachKeys();
    attachedSyncs -= 1;
    if (attachedSyncs === 0 && retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };
}

async function runReconcile(): Promise<void> {
  try {
    await coalescedRead(PIX_VAULT_SYNC_KEY, reconcile);
  } catch (error) {
    logSyncFailure("[pix] sharing the key failed:", error);
  } finally {
    scheduleNextRetry();
  }
}

async function reconcile(): Promise<void> {
  const session = currentSession();
  const me = useAppStore.getState().me;
  if (me === null) return;
  if (useKeyStore.getState().account?.userId !== me.id) {
    await loadOwnPix();
    return;
  }
  if (ownReadDue || shared === null || shared.session !== session || shared.userId !== me.id) {
    ownReadDue = false;
    await loadOwnPix();
  }
  const current = shared;
  if (current === null) return;
  const due = acceptedGroupIds(useAppStore.getState()).filter((groupId) => isDue(groupId, current));
  // Asking what the groups hold costs as much as sending one of them a copy.
  if (current.held === null && due.length > 1) current.held = await loadHeldCopies();
  if (shared !== current || !session.isCurrent()) return;
  await Promise.all(
    due.map(async (groupId) => {
      const mark = keyringMark(groupId);
      try {
        const publishedEpoch = await publishGroupPix(groupId, current.seal, current.held?.get(groupId));
        refusals.delete(groupId);
        current.epochs.set(groupId, publishedEpoch);
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        if (isPixChanged(error)) {
          ownReadDue = true;
          // Awaiting the queued follow-up from inside this run would wait on itself.
          void runReconcile();
          return;
        }
        if (error.code !== "group_locked") {
          logSyncFailure("[pix] sharing the key with a group failed:", error);
        }
        // A key saved meanwhile starts over, and this refusal was about the one before it.
        if (shared === current) recordRefusal(groupId, mark, error);
      }
    }),
  );
}

/** Without an answer every group is sent a copy, which is never wrong and only costs requests. */
async function loadHeldCopies(): Promise<Shared["held"]> {
  try {
    return await loadMyPixCopies();
  } catch (error) {
    logSyncFailure("[pix] reading the copies the groups hold failed:", error);
    return null;
  }
}

function keyringMark(groupId: string): KeyringMark {
  const { groupEpochs, openedEpochs } = useKeyStore.getState();
  return { epoch: groupEpochs[groupId], openedEpochs };
}

function isDue(groupId: string, { epochs }: Shared): boolean {
  const mark = keyringMark(groupId);
  const isShared = mark.epoch !== undefined && epochs.get(groupId) === mark.epoch;
  return !isShared && retryDue(groupId, mark);
}

function retryDue(groupId: string, { epoch, openedEpochs }: KeyringMark): boolean {
  const refusal = refusals.get(groupId);
  if (refusal === undefined) return true;
  if (Date.now() >= refusal.retryAt) return true;
  if (refusal.code !== "group_locked" || epoch === undefined) return false;
  return epoch !== refusal.epoch || openedEpochs !== refusal.openedEpochs;
}

function recordRefusal(groupId: string, mark: KeyringMark, error: RequestError): void {
  const previous = refusals.get(groupId);
  const attempt = previous?.code === error.code ? previous.attempt + 1 : 1;
  const delayMs = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
  refusals.set(groupId, { ...mark, code: error.code, attempt, retryAt: Date.now() + delayMs });
}

function scheduleNextRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (attachedSyncs === 0 || shared === null || refusals.size === 0) return;
  let earliest = Number.POSITIVE_INFINITY;
  for (const refusal of refusals.values()) {
    earliest = Math.min(earliest, refusal.retryAt);
  }
  retryTimer = setTimeout(
    () => {
      retryTimer = null;
      void runReconcile();
    },
    Math.max(0, earliest - Date.now()),
  );
}

/**
 * Group posts bind to one exact ciphertext, so epochs and held copies carry over
 * only while the account, the session and the ciphertext are all unchanged.
 */
function adoptSeal(session: Session, userId: string, seal: OwnPixSeal, held: Shared["held"]): void {
  const previous = shared;
  const sameSeal =
    previous !== null &&
    previous.session === session &&
    previous.userId === userId &&
    equalBytes(previous.seal.ct, seal.ct);
  shared = sameSeal ? { ...previous, seal } : { session, userId, seal, epochs: new Map<string, number>(), held };
  if (!sameSeal) refusals = new Map<string, GroupRefusal>();
}

function acceptedGroupIds(state: AppState): string[] {
  const userId = state.me?.id;
  return state.groupOrder.filter((groupId) => isAcceptedMember(state.groups[groupId]?.members, userId));
}

function gainedAcceptance(state: AppState, previous: AppState): boolean {
  const before = new Set(acceptedGroupIds(previous));
  return acceptedGroupIds(state).some((groupId) => !before.has(groupId));
}
