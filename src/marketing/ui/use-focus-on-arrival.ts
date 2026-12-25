"use client";

import { useEffect, useRef, type RefObject } from "react";

export function useFocusOnArrival(
  shown: boolean,
  playing: boolean,
  cameFromAnotherScreen = false,
): RefObject<HTMLHeadingElement | null> {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const wasShown = useRef(shown && !cameFromAnotherScreen);

  useEffect(() => {
    const arrived = shown && !wasShown.current;
    wasShown.current = shown;
    if (arrived && !playing) titleRef.current?.focus({ preventScroll: true });
  }, [shown, playing]);

  return titleRef;
}
