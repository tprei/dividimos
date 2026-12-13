import { equalBytes } from "@/lib/e2ee/bytes";
import { pixHint, type PixVaultV1 } from "@/lib/e2ee/pix-vault";
import { useAppStore, type AppState } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { OwnPixStatus } from "@/types/ledger";
import { getAuthGeneration } from "./client";
import {
  publishGroupPix,
  readMyPix,
  saveMyPix,
  type OwnPixOutcome,
  type OwnPixSeal,
} from "./pix";
import { LedgerError, isAbandonedRequest, logSyncFailure } from "./errors";
import { coalescedRead } from "./read-attempt";

const PIX_VAULT_SYNC_KEY = "pixVault";

type Shared = {
  auth: number;
  userId: string;
  seal: OwnPixSeal;
  epochs: Map<string, number>;
};

let shared: Shared | null = null;
let ownReadDue = true;
let statusTicket = 0;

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
  };
}

async function runReconcile(): Promise<void> {
  try {
    await coalescedRead(PIX_VAULT_SYNC_KEY, reconcile);
  } catch (error) {
    logSyncFailure("[pix] sharing the key failed:", error);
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
    try {
      current.epochs.set(groupId, await publishGroupPix(groupId, current.seal));
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      if (error.code === "pix_changed") {
        ownReadDue = true;
        // Awaiting the queued follow-up from inside this run would wait on itself.
        void runReconcile();
        return;
      }
      logSyncFailure("[pix] sharing the key with a group failed:", error);
    }
  }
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
