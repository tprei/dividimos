"use client";

import type { PanInfo } from "framer-motion";
import { useRef } from "react";
import { PULL_IGNORE_FIELDS } from "@/shared/device/use-pull-gesture";

const SWIPE_DISTANCE_PX = 56;
const SWIPE_VELOCITY_PX = 400;

/** Where a sideways drag already means something else, or would throw away work in progress. */
const SWIPE_IGNORE = `${PULL_IGNORE_FIELDS}, [data-swipe-row], [data-no-swipe]`;

type PanEvent = MouseEvent | TouchEvent | PointerEvent;

/** Left goes to the next option and right to the previous one; null when the drag was not a swipe. */
export function swipeTarget<T extends string>(
  options: readonly T[],
  current: T,
  { offset, velocity }: Pick<PanInfo, "offset" | "velocity">,
): T | null {
  if (Math.abs(offset.x) < Math.abs(offset.y) * 1.5) return null;
  if (Math.abs(offset.x) < SWIPE_DISTANCE_PX && Math.abs(velocity.x) < SWIPE_VELOCITY_PX) return null;
  return options[options.indexOf(current) + (offset.x < 0 ? 1 : -1)] ?? null;
}

/**
 * Moves between tabs with a sideways swipe. Spread the result on a `motion` element with
 * `touch-pan-y`, or the browser keeps the drag for itself.
 */
export function useTabSwipe<T extends string>({
  options,
  value,
  onSwipe,
}: {
  options: readonly T[];
  value: T;
  onSwipe: (next: T) => void;
}) {
  const ignored = useRef(false);
  return {
    onPanStart: (event: PanEvent) => {
      // A mouse drag selects text.
      const byMouse = "pointerType" in event && event.pointerType === "mouse";
      ignored.current = byMouse || (event.target instanceof Element && event.target.closest(SWIPE_IGNORE) !== null);
    },
    onPanEnd: (event: PanEvent, info: PanInfo) => {
      // The browser cancels the touch when it takes it over for a scroll or for its own back gesture.
      if (ignored.current || event.type === "pointercancel") return;
      const next = swipeTarget(options, value, info);
      if (next !== null) onSwipe(next);
    },
  };
}
