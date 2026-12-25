"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { watchOnScreen } from "./on-screen";

interface PausedOffscreenProps {
  className: string;
  children: ReactNode;
}

export function PausedOffscreen({ className, children }: PausedOffscreenProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return watchOnScreen(element, {}, (shown) => element.toggleAttribute("data-paused", !shown));
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
