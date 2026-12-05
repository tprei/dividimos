import { useAppStore } from "@/stores/app-store";
import { useBillStore } from "@/stores/bill-store";
import { archiveCurrentDraft, restoreAccountDraft } from "@/lib/bill-draft-isolation";
import { forgetAppleAccount, forgetGoogleAccount } from "@/lib/capacitor/auth";
import { clearPendingSignInName } from "@/lib/pending-sign-in-name";
import { runBootstrap } from "./bootstrap";
import {
  advanceAuthGeneration,
  getSupabase,
} from "./client";
import { invalidateSyncReads } from "./refresh";
import {
  detachLocalPushForSignOut,
  detachPushForSignOut,
} from "@/lib/push/detach";
import { clearPendingVendorChargeCancellations } from "./mutations-group";
import { invalidateNativeRegistration } from "@/lib/push/native-registration";
import { clearHeldNotificationDestination } from "@/lib/push/notification-destination";
import {
  clearAllAssignmentRoomCredentials,
  resetAssignmentRoomRuntime,
} from "./assignment-rooms";
import { stopAllAssignmentRoomRealtime } from "./assignment-room-realtime";
import { clearSessionCaches } from "@/lib/platform/session-caches";
import { clearAllClaimTokens } from "@/lib/claim-token-cache";
import { clearLinkAuthHandoff } from "@/lib/link-auth-handoff";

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

let deletionMarkerUserId: string | null = null;

function sharedSignOutTeardown(signedOutUserId: string | null): void {
  advanceAuthGeneration();
  stopAllAssignmentRoomRealtime();
  resetAssignmentRoomRuntime();
  clearAllAssignmentRoomCredentials();
  clearAllClaimTokens();
  clearLinkAuthHandoff();
  invalidateNativeRegistration();
  invalidateSyncReads();
  clearPendingVendorChargeCancellations();
  clearSessionCaches();
  clearPendingSignInName();
  void detachLocalPushForSignOut(signedOutUserId);
}

export async function currentSessionUserId(): Promise<string | null> {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw error;
  return data.session?.user.id ?? null;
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
      const completingDeletion =
        deletionMarkerUserId !== null && deletionMarkerUserId === signedOutUserId;
      if (!completingDeletion) {
        archiveCurrentDraft(signedOutUserId);
      }
      useBillStore.getState().reset();
      observedUserId = null;
      sharedSignOutTeardown(signedOutUserId);
      useAppStore.getState().reset();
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
    advanceAuthGeneration();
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
    invalidateSyncReads();
    clearPendingVendorChargeCancellations();
    archiveCurrentDraft(previousUserId);
    useBillStore.getState().reset();
    restoreAccountDraft(nextUserId);
    // The archived payload was written to the persist key by hand; pull it into
    // the in-memory store so the first mutation does not overwrite it with the
    // just-reset state.
    void useBillStore.persist.rehydrate();
    useAppStore.getState().reset();
    runBootstrap().catch(onError);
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
): Promise<SignOutResult> {
  deletionMarkerUserId = userId;
  try {
    sharedSignOutTeardown(userId);
    useBillStore.getState().reset();
    useAppStore.getState().reset();
  } catch (error) {
    return { ok: false, error };
  }
  try {
    // The plugin keeps the last identity token (with email and subject) in
    // UserDefaults; a deleted account must not leave it on the device.
    await forgetGoogleAccount();
    await forgetAppleAccount();
    const { error } = await getSupabase().auth.signOut({ scope: "local" });
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

export function clearAccountDeletionMarker(): void {
  deletionMarkerUserId = null;
}

export async function signOut(): Promise<SignOutResult> {
  try {
    await detachPushForSignOut();
    await forgetGoogleAccount();
    await forgetAppleAccount();
    const { error } = await getSupabase().auth.signOut();
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}
