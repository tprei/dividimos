"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { isDeletionSession } from "@/account/application/sign-in-listener";
import { startUp, startUpWhenVisible } from "@/account/application/start-up";
import { openAccountDraft } from "@/expenses/application/draft-owner";
import { showCachedGroups } from "@/groups/application/read-group";
import { useKeyStore } from "@/keys/application/keys-store";
import { unlockAccountKeys } from "@/keys/application/unlock-account";
import { registerNativePushToken } from "@/notifications/application/native-push";
import { selectNotificationTapsOpen } from "@/notifications/application/notification-taps";
import { takeHeldNotificationDestination } from "@/notifications/domain/notification-destination";
import { hasNativePushConsent } from "@/notifications/infrastructure/push-consent";
import { logSyncFailure, RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import type { AccountSignIn } from "./use-account-session";

export function useAccountStartup({
  signIn,
  knownGood,
  readyAccountId,
  reportBootstrapError,
  routeOnUnauthenticated,
  recaptureSession,
}: {
  signIn: AccountSignIn | null;
  knownGood: boolean;
  readyAccountId: string | null;
  reportBootstrapError: (err: unknown) => void;
  routeOnUnauthenticated: () => string;
  recaptureSession: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const hydrated = useAppStore((s) => s.hydrated);
  const me = useAppStore((s) => s.me);
  const bootstrapStatus = useAppStore((s) => s.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((s) => s.bootstrapErrorCode);
  const keyStatus = useKeyStore((s) => s.status);
  const notificationTapsOpen = useAppStore(selectNotificationTapsOpen);

  const [retrying, setRetrying] = useState(false);
  const [detectingKeys, setDetectingKeys] = useState(false);

  useEffect(() => {
    if (!hydrated || signIn === null) return;
    if (signIn.userId === null && isDeletionSession(signIn.session)) return;
    // The persisted profile never chooses whose cached ledgers get painted or
    // whose keys get ensured: the live session's account does.
    if (signIn.userId !== null) {
      openAccountDraft(signIn.userId);
      void showCachedGroups();
    }
    const keys = useKeyStore.getState();
    if (
      signIn.userId !== null &&
      keys.account?.userId !== signIn.userId &&
      useAppStore.getState().me?.id === signIn.userId
    ) {
      void unlockAccountKeys(signIn.userId)
        .catch((error: unknown) => logSyncFailure("[app-shell] account keys failed:", error))
        .then(() => startUp())
        .catch(reportBootstrapError);
      return startUpWhenVisible(reportBootstrapError);
    }
    startUp().catch(reportBootstrapError);
    return startUpWhenVisible(reportBootstrapError);
  }, [hydrated, signIn, reportBootstrapError]);

  useEffect(() => {
    if (readyAccountId === null || useKeyStore.getState().account?.userId === readyAccountId) return;
    void unlockAccountKeys(readyAccountId).catch((error: unknown) =>
      logSyncFailure("[app-shell] account keys failed:", error),
    );
  }, [readyAccountId]);

  useEffect(() => {
    if (keyStatus !== "needs_unlock") return;
    router.replace(`/auth/unlock?next=${encodeURIComponent(`${pathname}${window.location.search}`)}`);
  }, [keyStatus, router, pathname]);

  useEffect(() => {
    // Only an explicitly decoded, committed profile may route to onboarding: a
    // failed profile read must never look like "not onboarded".
    if (hydrated && knownGood && bootstrapStatus === "ready" && me && !me.onboarded) {
      // Carry where they were headed, so onboarding returns them to it
      // instead of dropping them on the dashboard.
      const destination = `${pathname}${window.location.search}`;
      router.replace(`/auth/onboard?next=${encodeURIComponent(destination)}`);
    }
  }, [hydrated, knownGood, bootstrapStatus, me, router, pathname]);

  useEffect(() => {
    // FCM tokens rotate while the app is closed. Refreshing here means an
    // opted-in device is reachable from the next cold start, instead of only
    // after the user happens to open Settings or a group.
    if (!knownGood || !me || !hasNativePushConsent(me.id)) return;
    void registerNativePushToken().catch(() => {
      // A failed refresh leaves the previous token registered; the next
      // startup or an explicit visit to Settings tries again.
    });
  }, [knownGood, me]);

  // Replay a notification tap that arrived while taps were not open yet. One
  // replay per tap: the slot empties here.
  useEffect(() => {
    if (!notificationTapsOpen) return;
    const destination = takeHeldNotificationDestination();
    if (destination !== null) router.push(destination);
  }, [notificationTapsOpen, router]);

  const retryBootstrap = useCallback(() => {
    if (bootstrapErrorCode === "session_unavailable") {
      useAppStore.getState().setBootstrapLoading();
      recaptureSession();
      return;
    }
    setRetrying(true);
    startUp()
      .catch((err) => {
        if (err instanceof RequestError && err.code === "account_deleted") return;
        if (err instanceof RequestError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
          router.replace(routeOnUnauthenticated());
          return;
        }
        toast.error(requestErrorMessage(err));
      })
      .finally(() => setRetrying(false));
  }, [bootstrapErrorCode, router, routeOnUnauthenticated, recaptureSession]);

  const retryKeyDetection = useCallback(() => {
    const userId = useAppStore.getState().me?.id ?? null;
    if (userId === null) return;
    setDetectingKeys(true);
    void unlockAccountKeys(userId)
      .catch((error: unknown) => toast.error(requestErrorMessage(error)))
      .finally(() => setDetectingKeys(false));
  }, []);

  return { retrying, retryBootstrap, detectingKeys, retryKeyDetection };
}
