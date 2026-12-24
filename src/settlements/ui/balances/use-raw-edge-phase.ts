"use client";

import { useEffect, useState } from "react";

const RAW_PHASE_MS = 800;

export function useRawEdgePhase(animateRaw: boolean): { showingRaw: boolean; toggleRawView: () => void } {
  const [introRaw, setIntroRaw] = useState(animateRaw);
  const [pinnedRaw, setPinnedRaw] = useState(false);

  useEffect(() => {
    if (!introRaw) return;
    const timer = setTimeout(() => setIntroRaw(false), RAW_PHASE_MS);
    return () => clearTimeout(timer);
  }, [introRaw]);

  const showingRaw = pinnedRaw || (introRaw && animateRaw);

  function toggleRawView() {
    if (pinnedRaw) {
      setPinnedRaw(false);
      setIntroRaw(false);
      return;
    }
    setPinnedRaw(true);
  }

  return { showingRaw, toggleRawView };
}
