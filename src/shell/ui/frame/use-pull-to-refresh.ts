"use client";

import { useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { startUp } from "@/account/application/start-up";
import { haptics } from "@/shared/device/haptics";
import { PULL_IGNORE_CONTROLS, usePullGesture } from "@/shared/device/use-pull-gesture";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { loadActivity } from "@/shell/application/load-activity";
import { allowsPullToRefresh } from "@/shell/domain/shell-routes";
import { useAppStore } from "@/store/app-store";
import { ACTIVITY_READ_KEY } from "@/store/read-keys";

const PULL_DONE_MS = 1_000;

export function usePullToRefresh({
  routeOnUnauthenticated,
  keyboardOpen,
  notificationsOpen,
  pendingHref,
}: {
  routeOnUnauthenticated: () => string;
  keyboardOpen: boolean;
  notificationsOpen: boolean;
  pendingHref: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const handleRefresh = useCallback(async (): Promise<boolean> => {
    try {
      const shouldRefreshActivity = useAppStore.getState().reads[ACTIVITY_READ_KEY] !== undefined;
      await Promise.all([
        startUp(),
        shouldRefreshActivity ? loadActivity() : Promise.resolve(),
      ]);
      return true;
    } catch (err) {
      if (err instanceof RequestError && err.code === "account_deleted") return false;
      if (err instanceof RequestError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
        router.replace(routeOnUnauthenticated());
        return false;
      }
      toast.error(requestErrorMessage(err));
      return false;
    }
  }, [router, routeOnUnauthenticated]);

  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  // One refresh at a time, whether the header button or the pull asked for it.
  const refresh = useCallback(async (): Promise<boolean> => {
    if (refreshInFlight.current) return false;
    refreshInFlight.current = true;
    setRefreshing(true);
    try {
      // Success feedback would otherwise fire on a failed refresh and tell the
      // user their data is current when it is not.
      const refreshed = await handleRefresh();
      if (refreshed) haptics.success();
      else haptics.error();
      return refreshed;
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [handleRefresh]);

  const screenRefresh = useMemo(
    () => ({ refreshing, refresh: () => void refresh() }),
    [refreshing, refresh],
  );

  // Wizards, detail screens, and settings never reload from a pull: the
  // gesture there is almost always a mis-read scroll or slider drag.
  const refreshEligible =
    allowsPullToRefresh(pathname) && !keyboardOpen && !notificationsOpen && !refreshing && pendingHref === null;

  // The hook reports the release synchronously; the refresh itself stays
  // async here so the pill keeps riding the offset until the data settles.
  const [pull, setPull] = useState<"idle" | "refreshing" | "done">("idle");
  const onPull = useCallback(() => {
    setPull("refreshing");
    refresh().then(
      (refreshed) => setPull(refreshed ? "done" : "idle"),
      () => setPull("idle"),
    );
  }, [refresh]);
  useEffect(() => {
    if (pull !== "done") return;
    const timer = window.setTimeout(() => setPull("idle"), PULL_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [pull]);

  const { distance: pullDistance, handlers: pullHandlers } = usePullGesture({
    enabled: refreshEligible,
    ignore: PULL_IGNORE_CONTROLS,
    onPull,
  });
  const reducedMotion = useReducedMotion() ?? false;
  // The content opens a gap the indicator rides in; at the threshold, and
  // while the pull's refresh runs, the gap fits the whole pill.
  let contentOffset = 0;
  if (!reducedMotion) contentOffset = pull === "idle" ? pullDistance * 0.55 : 52;

  return { pullDistance, pullHandlers, pull, contentOffset, screenRefresh };
}
