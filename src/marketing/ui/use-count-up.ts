"use client";

import { useEffect, useRef, useState } from "react";

const DURATION_MS = 420;

export function useCountUp(target: number): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);

  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : DURATION_MS;
    let began: number | null = null;
    let frame = 0;
    const step = (now: number) => {
      began ??= now;
      const progress = duration === 0 ? 1 : Math.min(1, (now - began) / duration);
      const next = Math.round(start + (target - start) * (1 - (1 - progress) ** 3));
      from.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return shown;
}
