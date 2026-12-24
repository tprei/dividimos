import { equalBytes } from "@/shared/kernel/bytes";
import { pixHint, type PixVaultV1 } from "@/settlements/infrastructure/pix-key-format";
import { useAppStore, type AppState } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import { getAuthGeneration } from "@/shared/backend/session";
import {
  publishGroupPix,
  readMyPix,
  saveMyPix,
  type OwnPixOutcome,
  type OwnPixSeal,
} from "./pix-keys";
import { LedgerError, isAbandonedRequest, logSyncFailure, type LedgerErrorCode } from "@/shared/kernel/request-error";
import { coalescedRead } from "@/store/read-status";

const PIX_VAULT_SYNC_KEY = "pixVault";
const RETRY_DELAYS_MS = [60_000, 120_000, 300_000, 600_000];

type Shared = {
  auth: number;
  userId: string;
  seal: OwnPixSeal;
  epochs: Map<string, number>;
};

type GroupRefusal = {
  epoch: number | undefined;
  code: LedgerErrorCode;
  attempt: number;
  retryAt: number;
};

let shared: Shared | null = null;
let ownReadDue = true;
let statusTicket = 0;
let refusals = new Map<string, GroupRefusal>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let attachedSyncs = 0;

export function selectVaultOwnPix(state: AppState): OwnPixStatus {
  return state.ownPix;
}

export async function refreshOwnPix(): Promise<void> {
  const me = useAppStore.getState().me;
  if (me === null) return;
  const auth = getAuthGeneration();
  const ticket = ++statusTicket;
  const isCurrent = () =>
    getAuthGeneration() === auth &&
    statusTicket === ticket &&
    useAppStore.getState().me?.id === me.id;

  if (useKeyStore.getState().account?.userId !== me.id) {
    shared = null;
    useAppStore.getState().setOwnPix({ kind: "locked" });
    return;
  }

  let outcome: OwnPixOutcome;
  try {
    outcome = await readMyPix();
  } catch (error) {
    if (isCurrent() && !isAbandonedRequest(error)) {
      const code = error instanceof LedgerError ? error.code : "unknown";
      useAppStore.getState().setOwnPix({ kind: "error", code });
    }
    throw error;
  }
  if (!isCurrent()) return;

  if (outcome.kind === "ready") {
    useAppStore.getState().setOwnPix({
      kind: "ready",
      type: outcome.pix.type,
      hint: outcome.hint,
    });
    adoptSeal(auth, me.id, { pix: outcome.pix, ct: outcome.ct });
    return;
  }
  shared = null;
  useAppStore.getState().setOwnPix(outcome);
}

export async function saveVaultProfilePix(expectedUserId: string, pix: PixVaultV1): Promise<void> {
  if (useAppStore.getState().me?.id !== expectedUserId) throw new LedgerError("unauthenticated");
  if (useKeyStore.getState().account?.userId !== expectedUserId) {
    throw new LedgerError("account_locked");
  }
  const auth = getAuthGeneration();
  const seal = await saveMyPix(pix);
  if (getAuthGeneration() !== auth || useAppStore.getState().me?.id !== expectedUserId) {
    throw new LedgerError("unauthenticated");
  }
  statusTicket += 1;
  useAppStore.getState().setOwnPix({ kind: "ready", type: pix.type, hint: pixHint(pix) });
  adoptSeal(auth, expectedUserId, seal);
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
    const unlocked =
      state.status === "ready" && (previous.status !== "ready" || state.userId !== previous.userId);
    if (unlocked) ownReadDue = true;
    if (unlocked || state.groupEpochs !== previous.groupEpochs) void runReconcile();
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
  const auth = getAuthGeneration();
  const me = useAppStore.getState().me;
  if (me === null) return;
  if (useKeyStore.getState().account?.userId !== me.id) {
    await refreshOwnPix();
    return;
  }
  if (ownReadDue || shared === null || shared.auth !== auth || shared.userId !== me.id) {
    ownReadDue = false;
    await refreshOwnPix();
  }
  const current = shared;
  if (current === null) return;
  for (const groupId of acceptedGroupIds(useAppStore.getState())) {
    if (shared !== current || getAuthGeneration() !== auth) return;
    const epoch = useKeyStore.getState().groupEpochs[groupId];
    if (epoch !== undefined && current.epochs.get(groupId) === epoch) continue;
    if (!retryDue(groupId, epoch)) continue;
    try {
      const publishedEpoch = await publishGroupPix(groupId, current.seal);
      refusals.delete(groupId);
      current.epochs.set(groupId, publishedEpoch);
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      if (error.code === "pix_changed") {
        ownReadDue = true;
        // Awaiting the queued follow-up from inside this run would wait on itself.
        void runReconcile();
        return;
      }
      if (error.code !== "group_locked") {
        logSyncFailure("[pix] sharing the key with a group failed:", error);
      }
      recordRefusal(groupId, epoch, error);
      if (error.code === "keys_rate_limited") return;
    }
  }
}

function retryDue(groupId: string, epoch: number | undefined): boolean {
  const refusal = refusals.get(groupId);
  if (refusal === undefined) return true;
  if (Date.now() >= refusal.retryAt) return true;
  if (refusal.code !== "group_locked" || epoch === undefined || epoch === refusal.epoch) return false;
  refusals.set(groupId, { ...refusal, epoch });
  return true;
}

function recordRefusal(groupId: string, epoch: number | undefined, error: LedgerError): void {
  const attempt = (refusals.get(groupId)?.attempt ?? 0) + 1;
  const delayMs = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
  refusals.set(groupId, { epoch, code: error.code, attempt, retryAt: Date.now() + delayMs });
}

function scheduleNextRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (attachedSyncs === 0 || refusals.size === 0) return;
  let earliest = Number.POSITIVE_INFINITY;
  for (const refusal of refusals.values()) {
    earliest = Math.min(earliest, refusal.retryAt);
  }
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void runReconcile();
  }, Math.max(0, earliest - Date.now()));
}

/**
 * Group posts bind to one exact ciphertext, so epochs carry over only while the
 * account, the auth generation and the ciphertext are all unchanged.
 */
function adoptSeal(auth: number, userId: string, seal: OwnPixSeal): void {
  const previous = shared;
  const sameSeal =
    previous !== null &&
    previous.auth === auth &&
    previous.userId === userId &&
    equalBytes(previous.seal.ct, seal.ct);
  shared = { auth, userId, seal, epochs: sameSeal ? previous.epochs : new Map<string, number>() };
  if (!sameSeal) refusals = new Map<string, GroupRefusal>();
}

function acceptedGroupIds(state: AppState): string[] {
  const userId = state.me?.id;
  return state.groupOrder.filter((groupId) =>
    state.groups[groupId]?.members.some(
      (member) => member.userId === userId && member.status === "accepted",
    ),
  );
}

function gainedAcceptance(state: AppState, previous: AppState): boolean {
  const before = new Set(acceptedGroupIds(previous));
  return acceptedGroupIds(state).some((groupId) => !before.has(groupId));
}
