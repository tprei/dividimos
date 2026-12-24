"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { useClientOnly } from "@/shared/device/use-client-only";
import { isPushSupported } from "@/notifications/ui/use-push-notifications";
import { PushFailure } from "@/shared/kernel/push-failure";
import { isNativePlatform } from "@/notifications/application/native-push";
import {
  grantWebPushPreviewConsent,
  hasWebPushPreviewConsent,
  revokeWebPushPreviewConsent,
  subscribeWebPushPreviewConsent,
  webPushPermissionGranted,
} from "@/keys/infrastructure/preview-consent";
import { publishWebPushPreviewKeys, withdrawWebPushPreview } from "@/keys/application/push-preview-keys";
import { useAppStore } from "@/store/app-store";

export interface WebPushPreviewControl {
  available: boolean;
  enabled: boolean;
  error: PushFailure | null;
  isLoading: boolean;
  setEnabled: (next: boolean) => Promise<void>;
}

async function grantPreviews(accountId: string): Promise<void> {
  if (!webPushPermissionGranted()) {
    const denied = typeof Notification !== "undefined" && Notification.permission === "denied";
    throw new PushFailure(denied ? "denied" : "config");
  }
  grantWebPushPreviewConsent(accountId);
  try {
    await publishWebPushPreviewKeys();
  } catch (cause) {
    revokeWebPushPreviewConsent(accountId);
    throw new PushFailure("worker", cause);
  }
}

/**
 * Per-account, per-browser choice to show group names in web push notifications.
 * Turning it off removes the keys this browser holds; a failed removal keeps the choice on.
 */
export function useWebPushPreview(): WebPushPreviewControl {
  const accountId = useAppStore((s) => s.me?.id ?? null);
  const available = useClientOnly(() => !isNativePlatform() && isPushSupported());
  const enabled = useSyncExternalStore(
    subscribeWebPushPreviewConsent,
    () => hasWebPushPreviewConsent(accountId),
    () => false,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<PushFailure | null>(null);

  const setEnabled = useCallback(
    async (next: boolean): Promise<void> => {
      if (accountId === null) return;
      setError(null);
      setIsLoading(true);
      try {
        if (next) {
          await grantPreviews(accountId);
        } else {
          await withdrawWebPushPreview(accountId);
        }
      } catch (cause) {
        setError(cause instanceof PushFailure ? cause : new PushFailure("worker", cause));
      } finally {
        setIsLoading(false);
      }
    },
    [accountId],
  );

  return { available, enabled, error, isLoading, setEnabled };
}
