"use client";

import { useCallback, useEffect, useState } from "react";
import { targetRect, type SpotlightRect } from "./tour-geometry";
import { TOUR_STEPS } from "./tour-steps";

/** Walks the steps, leaving out any whose control is not on the screen. */
export function useTourFlow({ showing, onEnd }: { showing: boolean; onEnd: () => void }) {
  const [index, setIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const last = index === TOUR_STEPS.length - 1;

  const next = useCallback(() => {
    if (last) onEnd();
    else setIndex((current) => current + 1);
  }, [last, onEnd]);

  useEffect(() => {
    if (!showing) return;
    const place = () => {
      const rect = targetRect(TOUR_STEPS[index].target);
      if (rect) setSpotlight(rect);
      else next();
    };
    let frame = 0;
    // The shell gives the page its new height one frame after a resize, and the menu moves with it.
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(place);
      });
    };
    follow();
    window.addEventListener("resize", follow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", follow);
    };
  }, [showing, index, next]);

  return { step: TOUR_STEPS[index], last, spotlight, next };
}
