"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useState, type ReactNode } from "react";
import { haptics } from "@/shared/device/haptics";
import { useTabSwipe } from "@/shared/device/use-tab-swipe";
import { cn } from "@/shared/ui/cn";
import { SegmentedControl } from "@/shared/ui/segmented-control";

/** Stays inside a screen's 16px gutter, so the panel never makes the page scroll sideways. */
const SLIDE_PX = 16;

export interface SwipeTabsProps {
  "aria-label": string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  /** The content of the current tab. */
  children: ReactNode;
  /** Stays in place under the content when the tab changes. */
  footer?: ReactNode;
  /** The swipe works on this whole box: let it grow to the bottom of the screen. */
  className?: string;
}

export function SwipeTabs({
  "aria-label": label,
  value,
  options,
  onChange,
  children,
  footer,
  className,
}: SwipeTabsProps) {
  const reduceMotion = useReducedMotion();
  const values = options.map((option) => option.value);
  const [shown, setShown] = useState({ value, direction: 0 });
  if (shown.value !== value) {
    setShown({ value, direction: values.indexOf(value) > values.indexOf(shown.value) ? 1 : -1 });
  }
  const swipe = useTabSwipe({
    options: values,
    value,
    onSwipe: (next) => {
      haptics.selectionChanged();
      onChange(next);
    },
  });

  return (
    <motion.div className={cn("flex touch-pan-y touch-pinch-zoom flex-col", className)} {...swipe}>
      <SegmentedControl aria-label={label} value={value} onChange={onChange} options={options} />
      <motion.div
        key={value}
        initial={reduceMotion || shown.direction === 0 ? false : { opacity: 0, x: shown.direction * SLIDE_PX }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
      >
        {children}
      </motion.div>
      {footer}
    </motion.div>
  );
}
