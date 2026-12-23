"use client";

import { BrandMark } from "@/components/shared/brand-mark";
import type { BrandMarkState } from "@/components/shared/brand-mark-motion";
import { cn } from "@/lib/utils";

/** Pill height plus the breathing room it keeps above the content. */
const PILL_CLEARANCE = 44;

export interface PullToRefreshIndicatorProps {
  /** Damped pull distance in px; 0 when no pull is in progress. */
  distance: number;
  /** Distance at which releasing fires the refresh. */
  threshold: number;
  /** How far the content has moved down; the pill rides in that gap. */
  contentOffset: number;
  refreshing: boolean;
  done?: boolean;
}

/**
 * Top-centre pill that follows a pull: one dot that divides into three, then
 * into the logo once releasing will refresh, with a label that says so.
 */
export function PullToRefreshIndicator({
  distance,
  threshold,
  contentOffset,
  refreshing,
  done = false,
}: PullToRefreshIndicatorProps) {
  const visible = refreshing || done || distance > 0;
  const armed = distance >= threshold;
  const progress = Math.min(distance / threshold, 1);
  let label = "Puxe para atualizar";
  let state: BrandMarkState = progress > 0.4 ? "dots" : "seed";
  if (done) {
    label = "Tudo em dia";
    state = "done";
  } else if (refreshing) {
    label = "Atualizando…";
    state = "working";
  } else if (armed) {
    label = "Solte para atualizar";
    state = "logo";
  }

  // With content that doesn't move (reduced motion), the pill simply sits at
  // the top edge; otherwise it slides down just above the content.
  const top = contentOffset > 0 ? contentOffset - PILL_CLEARANCE : 8;

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-40 flex justify-center",
        !visible && "invisible",
      )}
    >
      <span
        role="status"
        aria-live="polite"
        style={{
          transform: `translateY(${top}px)`,
          opacity: refreshing || done ? 1 : 0.4 + progress * 0.6,
        }}
        className={cn(
          "flex h-9 items-center gap-2 rounded-full border border-border bg-card pr-3.5 pl-1.5 text-xs font-semibold text-foreground shadow-md",
          distance === 0 && "transition-[transform,opacity] duration-200 motion-reduce:transition-none",
        )}
      >
        <BrandMark state={state} className="size-6" />
        {label}
      </span>
    </div>
  );
}
