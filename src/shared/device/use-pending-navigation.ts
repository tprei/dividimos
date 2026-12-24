"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { onNavigationStart } from "@/shared/device/navigation-start";

/** How long a navigation may stay pending before its skeleton replaces the old screen. */
export const PENDING_SKELETON_DELAY_MS = 120;

interface PendingScreen {
  href: string;
  from: string;
}

export interface PendingNavigation {
  /** Destination pathname of an in-flight navigation, or null. */
  href: string | null;
  /** True once that navigation has been pending for PENDING_SKELETON_DELAY_MS. */
  showSkeleton: boolean;
}

export function usePendingNavigation(): PendingNavigation {
  const pathname = usePathname();
  const [pending, setPending] = useState<PendingScreen | null>(null);
  const [revealed, setRevealed] = useState(false);

  if (pending !== null && pending.from !== pathname) {
    setPending(null);
    setRevealed(false);
  }

  const isPending = pending !== null;
  useEffect(() => {
    if (!isPending) return;
    const abandon = () => {
      setPending(null);
      setRevealed(false);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) abandon();
    };
    window.addEventListener("popstate", abandon);
    window.addEventListener("pageshow", restore);
    const timer = setTimeout(() => setRevealed(true), PENDING_SKELETON_DELAY_MS);
    return () => {
      window.removeEventListener("popstate", abandon);
      window.removeEventListener("pageshow", restore);
      clearTimeout(timer);
    };
  }, [isPending]);

  const begin = useCallback(
    (href: string) => {
      if (href === pathname) {
        setPending(null);
        setRevealed(false);
        return;
      }
      setPending({ href, from: pathname });
    },
    [pathname],
  );

  useEffect(() => onNavigationStart(begin), [begin]);

  return { href: pending?.href ?? null, showSkeleton: isPending && revealed };
}
