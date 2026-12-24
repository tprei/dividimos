"use client";

import {
  hasNativePushConsent,
  setNativePushConsent,
} from "@/notifications/infrastructure/push-consent";
import { PushFailure } from "@/shared/kernel/push-failure";
import {
  registerNativePushToken,
  unregisterNativePushToken,
} from "./native-push";
import type {
  PushAttempt,
  PushPermission,
  PushStateWriter,
} from "./push-state";

/**
 * Map Capacitor's PermissionState to our PushPermission type.
 * Capacitor uses 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied'.
 */
function mapNativePermission(state: string): PushPermission {
  if (state === "granted") return "granted";
  if (state === "denied") return "denied";
  return "default";
}

export async function reconcileNativePush(
  attempt: PushAttempt,
  state: PushStateWriter,
  accountId: string | null,
): Promise<void> {
  const {
    isCurrent,
    setPermission,
    setIsSubscribed,
    setIsInitializing,
    setError,
  } = state;
  try {
    // Native-only plugin: loaded on demand so web bundles never include it.
    const { PushNotifications } = await import(
      "@capacitor/push-notifications"
    );
    const result = await PushNotifications.checkPermissions();
    if (!isCurrent(attempt)) return;
    const mapped = mapNativePermission(result.receive);
    setPermission(mapped);

    // OS permission is not consent: it outlives an in-app opt-out and
    // older Android reports it granted without ever asking. Only this
    // account's own recorded choice enrolls the device.
    if (mapped !== "granted" || !hasNativePushConsent(accountId)) {
      if (isCurrent(attempt)) setIsSubscribed(false);
      return;
    }

    // Opted in before: re-register so the server holds this account's
    // current token, since tokens rotate and the row may have moved.
    try {
      await registerNativePushToken();
      if (isCurrent(attempt)) setIsSubscribed(true);
    } catch (cause) {
      if (!isCurrent(attempt)) return;
      setIsSubscribed(false);
      setError(new PushFailure("native", cause));
    }
  } finally {
    if (isCurrent(attempt)) setIsInitializing(false);
  }
}

export async function subscribeNativePush(
  attempt: PushAttempt,
  state: PushStateWriter,
  accountId: string | null,
): Promise<void> {
  const {
    isCurrent,
    setPermission,
    setIsSubscribed,
    setIsLoading,
    setError,
  } = state;
  try {
    // Without a signed-in account there is no owner for the token, so
    // nothing is requested, registered, or uploaded.
    if (accountId === null) return;
    // Native-only plugin: loaded on demand so web bundles never include it.
    const { PushNotifications } = await import(
      "@capacitor/push-notifications"
    );
    const result = await PushNotifications.requestPermissions();
    if (!isCurrent(attempt)) return;
    const mapped = mapNativePermission(result.receive);
    setPermission(mapped);

    if (mapped !== "granted") {
      setError(new PushFailure("denied"));
      return;
    }

    // Consent is recorded before registering so the token never exists
    // without it; a failed registration is retried on the next bootstrap.
    setNativePushConsent(accountId, true);

    await registerNativePushToken();
    if (!isCurrent(attempt)) return;
    setIsSubscribed(true);
  } catch (cause) {
    if (!isCurrent(attempt)) return;
    setIsSubscribed(false);
    setError(new PushFailure("native", cause));
  } finally {
    if (isCurrent(attempt)) setIsLoading(false);
  }
}

export async function unsubscribeNativePush(
  attempt: PushAttempt,
  state: PushStateWriter,
  accountId: string | null,
): Promise<void> {
  const { isCurrent, setIsSubscribed, setIsLoading, setError } = state;
  try {
    await unregisterNativePushToken();
    if (!isCurrent(attempt)) return;
    // Recorded before anything else so the choice survives a restart
    // even though OS permission stays granted.
    setNativePushConsent(accountId, false);
    setIsSubscribed(false);
  } catch (cause) {
    if (isCurrent(attempt)) setError(new PushFailure("native", cause));
  } finally {
    if (isCurrent(attempt)) setIsLoading(false);
  }
}
