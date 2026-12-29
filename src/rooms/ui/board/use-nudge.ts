import { useEffect, useRef } from "react";

const SHAKE: Keyframe[] = [0, -5, 5, -3, 2, 0].map((distance) => ({ transform: `translateX(${distance}px)` }));
const DIP: Keyframe[] = [{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }];

export function useNudge<Nudged extends HTMLElement>(count: number) {
  const nudged = useRef<Nudged>(null);
  useEffect(() => {
    if (count === 0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nudged.current?.animate(still ? DIP : SHAKE, { duration: 320, easing: "ease-out" });
  }, [count]);
  return nudged;
}
