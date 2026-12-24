import "@/account/application/connect-contexts";
import { useAppStore } from "@/store/app-store";
import { useBillStore } from "@/expenses/application/draft-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { closeKeystore, wipeKeystore } from "@/keys/infrastructure/key-storage";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { archiveCurrentDraft, restoreAccountDraft } from "@/expenses/infrastructure/draft-storage";
import { forgetAppleAccount, forgetGoogleAccount } from "@/account/infrastructure/native-sign-in";
import { clearPendingSignInName } from "@/account/infrastructure/pending-sign-in-name";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { runBootstrap } from "./start-up";
import { getSupabase } from "@/shared/backend/rpc";
import { advanceAuthGeneration, getAuthGeneration } from "@/shared/backend/session";
import { invalidateSyncReads } from "@/rooms/application/load-rooms";
import {
  detachLocalPushForSignOut,
  detachPushForSignOut,
} from "@/notifications/application/turn-off-push";
import { clearPendingVendorChargeCancellations } from "@/settlements/application/charge-someone";
import { invalidateNativeRegistration } from "@/notifications/application/native-push";
import { closeWebPushPreviewSession } from "@/keys/infrastructure/preview-key-storage";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { clearHeldNotificationDestination } from "@/notifications/domain/notification-destination";
import {
  clearAllAssignmentRoomCredentials,
  resetAssignmentRoomRuntime,
} from "@/rooms/application/room-actions";
import { stopAllAssignmentRoomRealtime } from "@/rooms/application/watch-room";
import { clearSessionCaches } from "@/account/infrastructure/session-caches";
import { clearAllClaimTokens } from "@/keys/infrastructure/claim-link-storage";
import { clearLinkAuthHandoff } from "@/account/infrastructure/sign-in-handoff";
import { clearDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import { ensureAccountKeys } from "@/keys/application/unlock-account";
import { LedgerError, logSyncFailure } from "@/shared/kernel/request-error";

function waitForAppStoreHydration(): Promise<void> {
  if (useAppStore.getState().hydrated) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      unsubFinish();
      unsubStore();
      resolve();
    };
    const unsubFinish = useAppStore.persist.onFinishHydration(() => {
      finish();
    });
    const unsubStore = useAppStore.subscribe((state) => {
      if (state.hydrated) {
        finish();
      }
    });
    if (useAppStore.getState().hydrated) {
      finish();
    }
  });
}

type IdentityEvent = "SIGNED_IN" | "SIGNED_OUT";

type DeletionSignOut = {
  userId: string;
  auth: number;
  cleanup: Promise<unknown[]> | null;
};

let deletionSignOut: DeletionSignOut | null = null;

let deletedEpoch: number | null = null;

export function isDeletionEpoch(auth: number): boolean {
  return deletedEpoch === auth;
}

async function discardLocalProjection(userId: string | null): Promise<void> {
  const [closed, cleared, previews] = await Promise.allSettled([
    userId === null ? undefined : closeKeystore(userId),
    wipeLedgerCache(),
    userId === null ? undefined : closeWebPushPreviewSession({ namespace: getSupabaseStorageNamespace(), userId }),
  ]);
  if (closed.status === "rejected") throw closed.reason;
  if (cleared.status === "rejected") throw cleared.reason;
  if (previews.status === "rejected") throw previews.reason;
}

export async function currentSessionUserId(): Promise<string | null> {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw error;
  return data.session?.user.id ?? null;
}

async function resetSignedOutSession(signedOutUserId: string | null): Promise<void> {
  advanceAuthGeneration();
  invalidateSyncReads();
  try {
    useKeyStore.getState().reset();
    useAppStore.getState().reset();
    useBillStore.getState().reset();
    clearAttemptIds();
    stopAllAssignmentRoomRealtime();
    resetAssignmentRoomRuntime();
    clearAllAssignmentRoomCredentials();
    clearAllClaimTokens();
    clearLinkAuthHandoff();
    invalidateNativeRegistration();
    clearPendingVendorChargeCancellations();
    clearSessionCaches();
    clearPendingSignInName();
    void detachLocalPushForSignOut(signedOutUserId);
  } finally {
    await discardLocalProjection(signedOutUserId);
  }
}

async function resetDeletedSession(userId: string): Promise<unknown[]> {
  try {
    clearDraftIntent();
    await resetSignedOutSession(userId);
    return [];
  } catch (error) {
    return [error];
  }
}

function claimDeletionSignOut(completion: DeletionSignOut): void {
  completion.cleanup ??= resetDeletedSession(completion.userId);
  completion.auth = getAuthGeneration();
  deletedEpoch = completion.auth;
}

export function attachAuthListener(
  onSignedOut: () => void,
  onError: (error: unknown) => void,
  initial?: { userId: string | null; preserveRuntimeOnDetach?: boolean },
): () => void {
  /**
   * `undefined` means no identity event has been observed yet, so the prior
   * identity must come from the store. An explicit `null` records a real
   * sign-out and must not fall back to stale stored data.
   */
  let observedUserId: string | null | undefined = initial?.userId;
  let disposed = false;
  /**
   * Events that arrived before the app store hydrated. Supabase runs this
   * callback while holding its auth lock, and every getSession/RPC waits on
   * that lock, so the callback never awaits: it queues until hydration and
   * replays in arrival order.
   */
  let pending: Array<{ event: IdentityEvent; userId: string | null }> | null = null;

  const priorUserId = (): string | null =>
    observedUserId === undefined ? useAppStore.getState().me?.id ?? null : observedUserId;

  const handle = (event: IdentityEvent, nextUserId: string | null) => {
    if (event === "SIGNED_OUT") {
      const signedOutUserId = priorUserId();
      observedUserId = null;
      const completion = deletionSignOut;
      if (completion?.auth === getAuthGeneration() &&
          (signedOutUserId === null || signedOutUserId === completion.userId)) {
        claimDeletionSignOut(completion);
        return;
      }
      archiveCurrentDraft(signedOutUserId);
      void resetSignedOutSession(signedOutUserId).catch((error: unknown) => {
        console.error("[auth] local teardown failed during sign-out:", error);
      });
      onSignedOut();
      return;
    }

    if (nextUserId === null) return;

    // Comparing against the remembered identity catches A -> B -> A, where the
    // store is momentarily empty because a reset already ran.
    if (nextUserId === priorUserId()) {
      observedUserId = nextUserId;
      return;
    }

    const previousUserId = priorUserId();
    observedUserId = nextUserId;
    const auth = advanceAuthGeneration();
    invalidateSyncReads();
    const localProjection = discardLocalProjection(previousUserId);
    stopAllAssignmentRoomRealtime();
    resetAssignmentRoomRuntime();
    if (previousUserId !== null) {
      clearAllAssignmentRoomCredentials();
      clearAllClaimTokens();
      clearLinkAuthHandoff();
    }
    invalidateNativeRegistration();
    // Same local detach as sign-out: it kills the pending registration and
    // deletes the FCM token, so A's server row goes stale instead of
    // delivering A's notifications to B's device. Never the authenticated
    // server detach — this session now belongs to B.
    void detachLocalPushForSignOut(previousUserId);
    // A tap held during A's session belongs to A's notification.
    clearHeldNotificationDestination();
    clearPendingVendorChargeCancellations();
    archiveCurrentDraft(previousUserId);
    useBillStore.getState().reset();
    clearAttemptIds();
    useKeyStore.getState().reset();
    restoreAccountDraft(nextUserId);
    // The archived payload was written to the persist key by hand; pull it into
    // the in-memory store so the first mutation does not overwrite it with the
    // just-reset state.
    void useBillStore.persist.rehydrate();
    useAppStore.getState().reset();
    const userId = nextUserId;
    void (async () => {
      try {
        await localProjection;
      } catch (error) {
        console.error("[auth] local teardown failed during an account switch:", error);
      }
      if (getAuthGeneration() !== auth) return;
      try {
        await ensureAccountKeys(userId);
      } catch (error) {
        logSyncFailure("[auth] account key setup failed during an account switch:", error);
        // Bootstrap runs regardless of key status; plaintext metadata keeps
        // the app usable while the keys settle.
      }
      if (getAuthGeneration() !== auth) return;
      await runBootstrap();
    })().catch((error: unknown) => {
      if (getAuthGeneration() === auth) onError(error);
    });
  };

  const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
    if (disposed) return;
    // TOKEN_REFRESHED and INITIAL_SESSION fire often without changing who is
    // signed in; invalidating on them would cancel healthy in-flight work.
    if (event !== "SIGNED_IN" && event !== "SIGNED_OUT") return;
    const userId = session?.user.id ?? null;

    if (pending) {
      pending.push({ event, userId });
      return;
    }
    if (observedUserId === undefined && !useAppStore.getState().hydrated) {
      pending = [{ event, userId }];
      void waitForAppStoreHydration().then(() => {
        const queued = pending ?? [];
        pending = null;
        for (const entry of queued) {
          if (disposed) return;
          handle(entry.event, entry.userId);
        }
      });
      return;
    }
    handle(event, userId);
  });

  return () => {
    if (disposed) return;
    // Mark disposed before unsubscribing so a callback already queued for this
    // listener cannot act, and advance once so an old root's in-flight requests
    // cannot publish into a remounted root.
    disposed = true;
    data.subscription.unsubscribe();
    if (initial?.preserveRuntimeOnDetach) return;
    advanceAuthGeneration();
    stopAllAssignmentRoomRealtime();
    resetAssignmentRoomRuntime();
    invalidateNativeRegistration();
  };
}

export type SignOutResult =
  | { ok: true }
  | { ok: false; error: unknown };

export async function completeAccountDeletionSignOut(
  userId: string,
  auth: number,
  onConfirmed?: (auth: number) => void,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  let completion: DeletionSignOut | null = null;
  try {
    if (await currentSessionUserId() !== userId || getAuthGeneration() !== auth) return errors;
    await forgetGoogleAccount();
    if (getAuthGeneration() !== auth) return errors;
    await forgetAppleAccount();
    if (await currentSessionUserId() !== userId || getAuthGeneration() !== auth) return errors;

    completion = { userId, auth, cleanup: null };
    deletionSignOut = completion;
    try {
      const { error } = await getSupabase().auth.signOut({ scope: "local" });
      if (error) errors.push(error);
    } catch (error) {
      errors.push(error);
    }

    // The SIGNED_OUT listener associates the teardown with this completion.
    // No identity read confirms it: the SDK answer plus the epoch decide, so a
    // listener that never ran (none attached, or a root torn down) still owes
    // the deleted session its local reset while this flow's epoch owns the
    // device.
    if (completion.cleanup === null && getAuthGeneration() === auth) {
      claimDeletionSignOut(completion);
    }
  } catch (error) {
    errors.push(error);
  } finally {
    if (completion?.cleanup) errors.push(...await completion.cleanup);
    if (deletionSignOut === completion) deletionSignOut = null;
  }
  if (completion !== null && completion.cleanup !== null) onConfirmed?.(completion.auth);
  return errors;
}

export async function removeLocalAccountKeys(expectedUserId: string): Promise<void> {
  const auth = getAuthGeneration();
  if (await currentSessionUserId() !== expectedUserId || getAuthGeneration() !== auth) {
    throw new LedgerError("unauthenticated");
  }
  const { error } = await getSupabase().auth.signOut({ scope: "local" });
  if (error) throw error;
  await wipeKeystore(expectedUserId);
}

export async function signOut(): Promise<SignOutResult> {
  try {
    await detachPushForSignOut();
    await forgetGoogleAccount();
    await forgetAppleAccount();
    const { error } = await getSupabase().auth.signOut({ scope: "local" });
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}
