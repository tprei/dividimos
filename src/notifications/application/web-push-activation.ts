"use client";

import {
  detachPushSubscription,
  fetchPushSubscriptionStatus,
  uploadPushSubscription,
} from "@/notifications/infrastructure/push-api";
import { serviceWorkerReady } from "@/notifications/infrastructure/service-worker";
import { PushFailure } from "@/shared/kernel/push-failure";
import type {
  PushAttempt,
  PushPermission,
  PushStateWriter,
} from "./push-state";
import { retryPendingPushDetaches } from "./turn-off-push";

function getVapidKey(): ArrayBuffer | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) return null;
  const padding = "=".repeat((4 - (key.length % 4)) % 4);
  const base64 = (key + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new ArrayBuffer(raw.length);
  const view = new Uint8Array(bytes);
  for (let i = 0; i < raw.length; i++) {
    view[i] = raw.charCodeAt(i);
  }
  return bytes;
}

/**
 * Does this subscription still target the deployed VAPID key? A rotated key
 * leaves a subscription that looks live locally but can never be delivered to.
 */
function matchesConfiguredKey(subscription: PushSubscription): boolean {
  const configured = getVapidKey();
  if (configured === null) return false;

  const applied = subscription.options?.applicationServerKey ?? null;
  if (applied === null) return false;

  const a = new Uint8Array(configured);
  const b = new Uint8Array(
    applied instanceof ArrayBuffer ? applied : new Uint8Array(0),
  );
  if (a.length === 0 || a.length !== b.length) return false;
  return a.every((byte, i) => byte === b[i]);
}

export async function reconcileWebPush(
  attempt: PushAttempt,
  state: PushStateWriter,
  isSupported: () => boolean,
): Promise<void> {
  const {
    isCurrent,
    setPermission,
    setIsSubscribed,
    setIsInitializing,
    setError,
  } = state;
  if (!isSupported()) {
    if (isCurrent(attempt)) {
      setPermission("unsupported");
      setIsSubscribed(false);
      setIsInitializing(false);
    }
    return;
  }

  if (!isCurrent(attempt)) return;
  setPermission(Notification.permission as PushPermission);

  try {
    await retryPendingPushDetaches();
    const registration = await serviceWorkerReady();
    if (!isCurrent(attempt)) return;
    let subscription = await registration.pushManager.getSubscription();
    if (!isCurrent(attempt)) return;

    if (subscription !== null && !matchesConfiguredKey(subscription)) {
      // The deployed VAPID key rotated: the old subscription can never be
      // delivered to again, so replace it rather than reporting enabled.
      if (!isCurrent(attempt)) return;
      await subscription.unsubscribe();
      if (!isCurrent(attempt)) return;
      subscription = null;

      const vapidKey = getVapidKey();
      if (vapidKey === null) {
        if (isCurrent(attempt)) {
          setIsSubscribed(false);
          setError(new PushFailure("config"));
        }
        return;
      }
      if (Notification.permission === "granted") {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: vapidKey,
        });
        if (!isCurrent(attempt)) return;
      }
    }

    if (subscription === null) {
      if (isCurrent(attempt)) setIsSubscribed(false);
      return;
    }

    // Server state decides: a row owned by another account, or no row at
    // all, means this account is not subscribed on this device.
    if (!isCurrent(attempt)) return;
    if (await fetchPushSubscriptionStatus(subscription.endpoint)) {
      if (isCurrent(attempt)) setIsSubscribed(true);
      return;
    }

    if (!isCurrent(attempt)) return;
    const uploaded = await uploadPushSubscription(subscription);
    if (isCurrent(attempt)) setIsSubscribed(uploaded);
  } catch (cause) {
    if (!isCurrent(attempt)) return;
    setIsSubscribed(false);
    setError(
      cause instanceof PushFailure ? cause : new PushFailure("worker", cause),
    );
  } finally {
    if (isCurrent(attempt)) setIsInitializing(false);
  }
}

export async function subscribeWebPush(
  attempt: PushAttempt,
  state: PushStateWriter,
  isSupported: () => boolean,
): Promise<void> {
  const {
    isCurrent,
    setPermission,
    setIsSubscribed,
    setIsLoading,
    setError,
  } = state;
  try {
    if (!isSupported()) {
      if (isCurrent(attempt)) {
        setPermission("unsupported");
        setError(new PushFailure("unsupported"));
      }
      return;
    }

    const result = await Notification.requestPermission();
    if (!isCurrent(attempt)) return;
    setPermission(result as PushPermission);

    if (result !== "granted") {
      setError(new PushFailure("denied"));
      return;
    }

    const vapidKey = getVapidKey();
    if (vapidKey === null) throw new PushFailure("config");

    const registration = await serviceWorkerReady();
    if (!isCurrent(attempt)) return;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKey,
    });
    if (!isCurrent(attempt)) return;

    try {
      const uploaded = await uploadPushSubscription(subscription);
      if (isCurrent(attempt)) setIsSubscribed(uploaded);
    } catch (cause) {
      if (isCurrent(attempt)) await subscription.unsubscribe();
      throw cause;
    }
  } catch (cause) {
    if (!isCurrent(attempt)) return;
    setIsSubscribed(false);
    setError(
      cause instanceof PushFailure ? cause : new PushFailure("worker", cause),
    );
  } finally {
    if (isCurrent(attempt)) setIsLoading(false);
  }
}

export async function unsubscribeWebPush(
  attempt: PushAttempt,
  state: PushStateWriter,
  isSupported: () => boolean,
): Promise<void> {
  const {
    isCurrent,
    setPermission,
    setIsSubscribed,
    setIsLoading,
    setError,
  } = state;
  try {
    if (!isSupported()) {
      if (isCurrent(attempt)) setPermission("unsupported");
      return;
    }

    const registration = await serviceWorkerReady();
    if (!isCurrent(attempt)) return;
    const subscription = await registration.pushManager.getSubscription();
    if (!isCurrent(attempt)) return;

    if (subscription !== null) {
      const detached = await detachPushSubscription(subscription.endpoint);
      if (!isCurrent(attempt)) return;

      // Dropping it locally stops delivery here regardless, but a server
      // row left behind is a real failure the user can retry.
      await subscription.unsubscribe();
      if (!detached) throw new PushFailure("server");
    }

    if (isCurrent(attempt)) setIsSubscribed(false);
  } catch (cause) {
    if (!isCurrent(attempt)) return;
    setIsSubscribed(false);
    setError(
      cause instanceof PushFailure ? cause : new PushFailure("worker", cause),
    );
  } finally {
    if (isCurrent(attempt)) setIsLoading(false);
  }
}
