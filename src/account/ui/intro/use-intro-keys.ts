"use client";

import { useEffect, useEffectEvent, type RefObject } from "react";
import type { AutoAdvance } from "./use-auto-advance";

interface UseIntroKeysOptions {
  step: (direction: 1 | -1) => void;
  resume: AutoAdvance["resume"];
  loginRef: RefObject<HTMLElement | null>;
}

export function useIntroKeys({ step, resume, loginRef }: UseIntroKeysOptions): void {
  const onArrowKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof Element && event.target.closest("input, select, textarea") !== null) return;
    if (event.target instanceof Node && loginRef.current?.contains(event.target)) return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? 1 : -1);
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onArrowKey(event);
    const release = () => resume("press");
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [resume]);
}
