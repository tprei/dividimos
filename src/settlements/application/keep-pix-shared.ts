import { equalBytes } from "@/shared/kernel/bytes";
import { pixHint } from "@/settlements/infrastructure/pix-key-format";
import { type PixVaultV1 } from "../domain/pix-key";
import { useAppStore, type AppState } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import { publishGroupPix, loadMyPix, saveMyPix, type OwnPixOutcome, type OwnPixSeal } from "./pix-keys";
import {
  RequestError,
  isAbandonedRequest,
  logSyncFailure,
  type RequestErrorCode,
} from "@/shared/kernel/request-error";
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
};

type GroupRefusal = {
  epoch: number | undefined;
  code: RequestErrorCode;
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

export async function loadOwnPix(): Promise<void> {
  const me = useAppStore.getState().me;
  if (me === null) return;
  const session = currentSession();
  const ticket = ++statusTicket;
  const isCurrent = () =>
    session.isCurrent() &&
    statusTicket === ticket &&
    useAppStore.getState().me?.id === me.id;

  if (useKeyStore.getState().account?.userId !== me.id) {
    shared = null;
    useAppStore.getState().setOwnPix({ kind: "locked" });
    return;
  }

  let outcome: OwnPixOutcome;
  try {
    outcome = await loadMyPix();
  } catch (error) {
    if (isCurrent() && !isAbandonedRequest(error)) {
      const code = error instanceof RequestError ? error.code : "unknown";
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
    adoptSeal(session, me.id, { pix: outcome.pix, ct: outcome.ct });
    return;
  }
  shared = null;
  useAppStore.getState().setOwnPix(outcome);
}

export async function saveVaultProfilePix(expectedUserId: string, pix: PixVaultV1): Promise<void> {
  if (useAppStore.getState().me?.id !== expectedUserId) throw new RequestError("unauthenticated");
  if (useKeyStore.getState().account?.userId !== expectedUserId) {
    throw new RequestError("account_locked");
  }
  const session = currentSession();
  const seal = await saveMyPix(pix);
  if (!session.isCurrent() || useAppStore.getState().me?.id !== expectedUserId) {
    throw new RequestError("unauthenticated");
  }
  statusTicket += 1;
  useAppStore.getState().setOwnPix({ kind: "ready", type: pix.type, hint: pixHint(pix) });
  adoptSeal(session, expectedUserId, seal);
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
  for (const groupId of acceptedGroupIds(useAppStore.getState())) {
    if (shared !== current || !session.isCurrent()) return;
    const epoch = useKeyStore.getState().groupEpochs[groupId];
    if (epoch !== undefined && current.epochs.get(groupId) === epoch) continue;
    if (!retryDue(groupId, epoch)) continue;
    try {
      const publishedEpoch = await publishGroupPix(groupId, current.seal);
      refusals.delete(groupId);
      current.epochs.set(groupId, publishedEpoch);
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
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

function recordRefusal(groupId: string, epoch: number | undefined, error: RequestError): void {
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
 * account, the session and the ciphertext are all unchanged.
 */
function adoptSeal(session: Session, userId: string, seal: OwnPixSeal): void {
  const previous = shared;
  const sameSeal =
    previous !== null &&
    previous.session === session &&
    previous.userId === userId &&
    equalBytes(previous.seal.ct, seal.ct);
  shared = { session, userId, seal, epochs: sameSeal ? previous.epochs : new Map<string, number>() };
  if (!sameSeal) refusals = new Map<string, GroupRefusal>();
}

function acceptedGroupIds(state: AppState): string[] {
  const userId = state.me?.id;
  return state.groupOrder.filter((groupId) =>
    isAcceptedMember(state.groups[groupId]?.members, userId),
  );
}

function gainedAcceptance(state: AppState, previous: AppState): boolean {
  const before = new Set(acceptedGroupIds(previous));
  return acceptedGroupIds(state).some((groupId) => !before.has(groupId));
}
