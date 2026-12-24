"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

const SLIDE = { duration: 240, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };

const TAB_PATHS: Readonly<Record<string, true>> = {
  "/app": true,
  "/app/conversations": true,
  "/app/bill/new": true,
  "/app/groups": true,
  "/app/profile": true,
};

export function screenDepth(pathname: string): number {
  return TAB_PATHS[pathname] ? 0 : pathname.split("/").filter(Boolean).length - 1;
}

export interface ScreenSlideProps {
  pathname: string;
  className?: string;
  children: ReactNode;
}

export function ScreenSlide({ pathname, className, children }: ScreenSlideProps) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(pathname);
  const alreadyMoved = useRef<string | null>(null);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      alreadyMoved.current = event.hasUAVisualTransition ? window.location.pathname : null;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    const step = screenDepth(pathname) - screenDepth(previous.current);
    previous.current = pathname;
    const swiped = alreadyMoved.current === pathname;
    alreadyMoved.current = null;
    if (swiped || step === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    ref.current?.animate(
      [
        { transform: `translateX(${step > 0 ? 18 : -18}%)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      SLIDE,
    );
  }, [pathname]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
