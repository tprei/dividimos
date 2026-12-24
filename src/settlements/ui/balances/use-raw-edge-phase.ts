"use client";

import { useEffect, useState } from "react";

const RAW_PHASE_MS = 800;

interface RawEdgePhaseOptions {
  replayKey: number;
  animateRaw: boolean;
}

export function useRawEdgePhase({
  replayKey,
  animateRaw,
}: RawEdgePhaseOptions): { showingRaw: boolean; toggleRawView: () => void } {
  const [phase, setPhase] = useState<{ key: number; raw: boolean }>({
    key: replayKey,
    raw: animateRaw,
  });
  const [pinnedRaw, setPinnedRaw] = useState(false);
  if (phase.key !== replayKey) {
    setPhase({ key: replayKey, raw: animateRaw });
    setPinnedRaw(false);
  }

  useEffect(() => {
    if (!phase.raw) return;
    const timer = setTimeout(
      () =>
        setPhase((current) =>
          current.key === phase.key ? { key: current.key, raw: false } : current,
        ),
      RAW_PHASE_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  const showingRaw = pinnedRaw || (phase.raw && animateRaw);

  function toggleRawView() {
    if (pinnedRaw) {
      setPinnedRaw(false);
      setPhase((current) => ({ key: current.key, raw: false }));
      return;
    }
    setPinnedRaw(true);
  }

  return { showingRaw, toggleRawView };
}
