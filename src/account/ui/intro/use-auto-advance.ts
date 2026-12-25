"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

export const INTRO_AUTO_ADVANCE_MS = 1500;

export type AutoAdvancePause = "press" | "focus" | "hidden" | "held";

export interface AutoAdvance {
  /** True while the countdown to the next slide runs. */
  counting: boolean;
  /** Changes every time a countdown restarts, so the progress fill can restart with it. */
  cycle: number;
  /** True after someone asked the story to wait, until they ask it to go on. */
  held: boolean;
  /** Someone is playing with the step: it counts as finished, and waits for them. */
  hold(): void;
  toggleHold(): void;
  settle(): void;
  /** The step is playing again from its first frame. */
  restart(): void;
  pause(reason: AutoAdvancePause): void;
  resume(reason: AutoAdvancePause): void;
}

interface AutoAdvanceOptions {
  enabled: boolean;
  slide: number;
  onAdvance: () => void;
}

function without(reason: AutoAdvancePause) {
  return (current: ReadonlySet<AutoAdvancePause>) =>
    current.has(reason) ? new Set([...current].filter((other) => other !== reason)) : current;
}

/**
 * Once the current slide's scene settles and nobody is touching, focusing or hiding the intro,
 * waits INTRO_AUTO_ADVANCE_MS and advances. Any interaction pauses; the next settle or resume
 * starts a fresh countdown.
 */
export function useAutoAdvance({ enabled, slide, onAdvance }: AutoAdvanceOptions): AutoAdvance {
  const [settled, setSettled] = useState(false);
  const [cycle, setCycle] = useState(0);
  const [pauses, setPauses] = useState<ReadonlySet<AutoAdvancePause>>(
    () => new Set<AutoAdvancePause>(typeof document !== "undefined" && document.hidden ? ["hidden"] : []),
  );
  const [trackedSlide, setTrackedSlide] = useState(slide);
  const advance = useEffectEvent(onAdvance);

  if (trackedSlide !== slide) {
    setTrackedSlide(slide);
    setSettled(false);
    setPauses(without("held"));
  }

  const counting = enabled && settled && pauses.size === 0;

  useEffect(() => {
    if (!counting) return;
    const timer = window.setTimeout(() => {
      setSettled(false);
      advance();
    }, INTRO_AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [counting, cycle]);

  const pause = useCallback((reason: AutoAdvancePause) => {
    setPauses((current) => (current.has(reason) ? current : new Set(current).add(reason)));
  }, []);

  const resume = useCallback((reason: AutoAdvancePause) => {
    setPauses(without(reason));
  }, []);

  useEffect(() => {
    const onVisibility = () => (document.hidden ? pause("hidden") : resume("hidden"));
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [pause, resume]);

  const settle = useCallback(() => {
    setSettled(true);
    setCycle((current) => current + 1);
  }, []);

  const restart = useCallback(() => {
    setSettled(false);
    resume("held");
  }, [resume]);

  const held = pauses.has("held");
  const hold = () => {
    settle();
    pause("held");
  };
  const toggleHold = () => {
    if (!held) {
      pause("held");
      return;
    }
    resume("held");
    resume("focus");
  };

  return { counting, cycle, held, hold, toggleHold, settle, restart, pause, resume };
}
