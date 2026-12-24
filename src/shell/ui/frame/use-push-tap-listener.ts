"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { selectNotificationTapsOpen } from "@/notifications/application/notification-taps";
import {
  holdNotificationDestination,
  resolveNotificationDestination,
  takeHeldNotificationDestination,
} from "@/notifications/domain/notification-destination";
import { useAppStore } from "@/store/app-store";

export function usePushTapListener() {
  const router = useRouter();

  useEffect(() => {
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { PushNotifications } = await import(
          "@capacitor/push-notifications"
        );
        const listener = await PushNotifications.addListener(
          "pushNotificationActionPerformed",
          (action) => {
            const destination = resolveNotificationDestination(
              action.notification?.data?.url,
            );
            if (destination === null) return;
            if (selectNotificationTapsOpen(useAppStore.getState())) {
              // An older held tap must not replay over this newer one.
              takeHeldNotificationDestination();
              router.push(destination);
            } else {
              holdNotificationDestination(destination);
            }
          },
        );
        if (cancelled) {
          await listener.remove();
        } else {
          handle = listener;
        }
      } catch {
        // Capacitor not available (e.g. web) — ignore
      }
    })();
    return () => {
      cancelled = true;
      handle?.remove().catch(() => {});
    };
  }, [router]);
}
