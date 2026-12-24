"use client";

import { useEffect, useRef, type RefObject } from "react";

const PERSON_MOVES = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

export function useLinkedSection(): RefObject<HTMLDivElement | null> {
  const sections = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    if (target === null || sections.current === null || !sections.current.contains(target)) return;
    const observer = new ResizeObserver(() => target.scrollIntoView({ block: "start" }));
    observer.observe(sections.current);
    const stop = () => observer.disconnect();
    for (const move of PERSON_MOVES) window.addEventListener(move, stop, { once: true, passive: true });
    return () => {
      stop();
      for (const move of PERSON_MOVES) window.removeEventListener(move, stop);
    };
  }, []);

  return sections;
}
