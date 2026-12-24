"use client";

import { useCallback, useLayoutEffect, useRef, type UIEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { usePendingNavigation } from "@/shared/device/use-pending-navigation";
import { routeSkeletonFor } from "./route-skeleton";

/**
 * Which screen the shell shows. A tapped screen that is slow to arrive shows its skeleton, and going
 * back before it arrives returns to the screen the person left, at the same scroll position.
 */
export function useShownScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const pending = usePendingNavigation();
  const pendingPath = pending.showSkeleton ? pending.href : null;
  const leaving = pendingPath !== null && routeSkeletonFor(pendingPath) !== null;

  const mainRef = useRef<HTMLElement>(null);
  const scrollTop = useRef(0);
  const leftFrom = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (leaving) {
      leftFrom.current = pathname;
      return;
    }
    if (leftFrom.current === pathname && mainRef.current) mainRef.current.scrollTop = scrollTop.current;
    leftFrom.current = null;
  }, [leaving, pathname]);

  const stay = useCallback(() => {
    router.replace(`${window.location.pathname}${window.location.search}`);
  }, [router]);
  useBackHandler(leaving, stay);

  const rememberScroll = useCallback(
    (event: UIEvent<HTMLElement>) => {
      if (!leaving) scrollTop.current = event.currentTarget.scrollTop;
    },
    [leaving],
  );

  return {
    screen: { path: leaving ? pendingPath : pathname, pendingHref: pending.href, leaving, stay },
    mainRef,
    rememberScroll,
  };
}

export type ShownScreen = ReturnType<typeof useShownScreen>["screen"];
