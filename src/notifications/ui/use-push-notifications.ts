"use client";

import { useCallback, useEffect } from "react";
import { isNativePlatform } from "@/notifications/application/native-push";
import {
  reconcileNativePush,
  subscribeNativePush,
  unsubscribeNativePush,
} from "@/notifications/application/native-push-activation";
import type { PushPermission } from "@/notifications/application/push-state";
import {
  reconcileWebPush,
  subscribeWebPush,
  unsubscribeWebPush,
} from "@/notifications/application/web-push-activation";
import type { PushFailure } from "@/shared/kernel/push-failure";
import { usePushState } from "./use-push-state";

export interface UsePushNotificationsReturn {
  permission: PushPermission;
  /** Whether the user is subscribed on this device */
  isSubscribed: boolean;
  /** Whether a subscribe/unsubscribe operation is in progress */
  isLoading: boolean;
  /** True until the initial permission + subscription check resolves. */
  isInitializing: boolean;
  /** Whether running inside a native Capacitor shell */
  isNative: boolean;
  /** Why activation failed, if it did. Null once a retry succeeds. */
  error: PushFailure | null;
  /** Re-read server state for the current account and repair what drifted. */
  retry: () => Promise<void>;
  /** Request permission and subscribe to push notifications. Must be called from a user gesture. */
  subscribe: () => Promise<void>;
  /** Unsubscribe from push notifications on this device */
  unsubscribe: () => Promise<void>;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isPushUnasked(): boolean {
  return !isNativePlatform() && isPushSupported() && Notification.permission === "default";
}

export function usePushNotifications(): UsePushNotificationsReturn {
  const {
    permission,
    isSubscribed,
    isLoading,
    isInitializing,
    error,
    accountId,
    beginAttempt,
    writer,
  } = usePushState();
  const native = isNativePlatform();

  const reconcile = useCallback(async () => {
    const attempt = beginAttempt();
    writer.setError(null);
    writer.setIsInitializing(true);

    if (native) {
      await reconcileNativePush(attempt, writer, accountId);
      return;
    }
    await reconcileWebPush(attempt, writer, isPushSupported);
  }, [accountId, beginAttempt, native, writer]);

  // Re-runs on account change: the previous account's subscription state says
  // nothing about this one.
  useEffect(() => {
    void reconcile();
  }, [reconcile, accountId]);

  const subscribe = useCallback(async () => {
    const attempt = beginAttempt();
    writer.setIsLoading(true);
    writer.setError(null);

    if (native) {
      await subscribeNativePush(attempt, writer, accountId);
      return;
    }
    await subscribeWebPush(attempt, writer, isPushSupported);
  }, [accountId, beginAttempt, native, writer]);

  const unsubscribe = useCallback(async () => {
    const attempt = beginAttempt();
    writer.setIsLoading(true);
    writer.setError(null);

    if (native) {
      await unsubscribeNativePush(attempt, writer, accountId);
      return;
    }
    await unsubscribeWebPush(attempt, writer, isPushSupported);
  }, [accountId, beginAttempt, native, writer]);

  const retry = useCallback(async () => {
    writer.setIsLoading(true);
    try {
      await reconcile();
    } finally {
      writer.setIsLoading(false);
    }
  }, [reconcile, writer]);

  return {
    permission,
    isSubscribed,
    isLoading,
    isInitializing,
    isNative: native,
    error,
    subscribe,
    unsubscribe,
    retry,
  };
}
