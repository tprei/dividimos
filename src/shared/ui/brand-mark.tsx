"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { morphBrandMark, type BrandMarkState } from "@/shared/ui/brand-mark-motion";
import { cn } from "@/shared/ui/cn";
import styles from "@/shared/ui/brand-mark.module.css";

function Bar({ className }: { className: string }) {
  return (
    <g data-part="" className={className}>
      <circle data-part="" className={styles.top} cy="-5.5" r="2.5" />
      <rect data-part="" className={styles.stem} x="-2.5" y="-5.5" width="5" height="11" />
      <circle data-part="" className={styles.foot} cy="5.5" r="2.5" />
    </g>
  );
}

interface BrandMarkProps {
  state?: BrandMarkState;
  from?: BrandMarkState;
  className?: string;
}

export function BrandMark({ state = "logo", from, className }: BrandMarkProps) {
  const ref = useRef<SVGSVGElement>(null);
  const morph = useRef<Animation[]>([]);
  const [firstState] = useState(from ?? state);
  const shown = useRef(firstState);

  useLayoutEffect(() => {
    if (!ref.current || shown.current === state) return;
    shown.current = state;
    morph.current = morphBrandMark(ref.current, state, morph.current);
  }, [state]);

  return (
    <svg
      ref={ref}
      data-slot="brand-mark"
      data-state={firstState}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn(styles.mark, "size-5 shrink-0", className)}
    >
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <g transform="translate(16 16)">
        <g data-part="" className={styles.face}>
          <g transform="translate(-8 0)">
            <circle data-part="" className={styles.left} r="3" />
          </g>
          <g transform="translate(8 0)">
            <circle data-part="" className={styles.right} r="3" />
          </g>
          <path data-part="" className={styles.frown} d="M-6 2.6Q0 -4 6 2.6" />
          <Bar className={styles.leg} />
          <Bar className={styles.bar} />
        </g>
      </g>
    </svg>
  );
}
