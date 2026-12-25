"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { watchOnScreen } from "./on-screen";

const NEAR_PX = 600;

interface NearSectionProps {
  id?: string;
  className: string;
  children: ReactNode;
}

export function NearSection({ id, className, children }: NearSectionProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = ref.current;
    if (!section) return;
    return watchOnScreen(section, { margin: NEAR_PX }, (near) => section.toggleAttribute("data-far", !near));
  }, []);

  return (
    <section ref={ref} id={id} tabIndex={id ? -1 : undefined} data-far="" className={className}>
      {children}
    </section>
  );
}
