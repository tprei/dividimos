"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { startLiveUpdates } from "@/account/application/live-updates";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import { loadDeviceApprovals } from "@/keys/application/approve-device";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import { attachPixVaultSync } from "@/settlements/application/keep-pix-shared";
import { useAppStore } from "@/store/app-store";

export function useAppListeners({
  routeOnUnauthenticated,
  reportBootstrapError,
}: {
  routeOnUnauthenticated: () => string;
  reportBootstrapError: (err: unknown) => void;
}) {
  const router = useRouter();

  useEffect(() => {
    void useAppStore.persist.rehydrate();

    const refreshApprovals = () => { void loadDeviceApprovals().catch(() => {}); };
    const stopRealtime = startLiveUpdates(refreshApprovals);
    const stopWatchingKeys = useKeyStore.subscribe((state, previous) => {
      if (state.status === "ready" && (previous.status !== "ready" || previous.userId !== state.userId)) {
        refreshApprovals();
        void loadLockedGroups().catch(() => undefined);
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshApprovals();
    };
    document.addEventListener("visibilitychange", onVisible);
    refreshApprovals();
    const stopAuth = attachAuthListener(() => {
      router.replace(routeOnUnauthenticated());
    }, reportBootstrapError);
    const stopPixVault = attachPixVaultSync();

    return () => {
      stopRealtime();
      stopAuth();
      stopWatchingKeys();
      stopPixVault();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, reportBootstrapError, routeOnUnauthenticated]);
}
