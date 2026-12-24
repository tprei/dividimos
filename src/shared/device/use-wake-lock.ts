"use client";

import { useEffect } from "react";

export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let held: WakeLockSentinel | null = null;
    let requesting = false;
    let closed = false;

    const release = (sentinel: WakeLockSentinel) => {
      sentinel.release().catch(() => undefined);
    };
    const sync = async () => {
      if (document.visibilityState !== "visible") {
        if (held) release(held);
        held = null;
        return;
      }
      if (requesting || (held && !held.released)) return;
      requesting = true;
      const sentinel = await navigator.wakeLock.request("screen").catch(() => null);
      requesting = false;
      if (sentinel && (closed || document.visibilityState !== "visible")) release(sentinel);
      else held = sentinel;
    };

    const onVisibility = () => void sync();
    document.addEventListener("visibilitychange", onVisibility);
    void sync();
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (held) release(held);
    };
  }, [active]);
}
