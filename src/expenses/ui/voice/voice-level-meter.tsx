"use client";

import { useReducedMotion } from "framer-motion";
import { useState } from "react";
import { Skeleton } from "@/shared/ui/skeleton";
import { cn } from "@/shared/ui/cn";

export type VoiceMeterState = "idle" | "listening" | "working";

export interface VoiceLevelMeterProps {
  state: VoiceMeterState;
  /** Mic loudness 0..1; only meaningful when `live`. */
  level: number;
  /** The engine reports real loudness (recorder); otherwise bars breathe on their own. */
  live: boolean;
}

const BARS = 28;
const QUIET_SCALE = 0.12;
/** A resting silhouette: tall in the middle, short at the edges. */
const ENVELOPE = Array.from({ length: BARS }, (_, i) => 0.3 + 0.55 * Math.sin((Math.PI * i) / (BARS - 1)));

/**
 * The mic's waveform strip. With a real level feed it scrolls the last
 * second of loudness right to left; with reduced motion it holds the
 * silhouette still and lets brightness carry the level instead. While the
 * words turn into a bill, the bars fold away and the bill's row takes over.
 */
export function VoiceLevelMeter({ state, level, live }: VoiceLevelMeterProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const [history, setHistory] = useState<number[]>(() => Array.from({ length: BARS }, () => 0));
  const [lastLevel, setLastLevel] = useState(level);
  if (level !== lastLevel) {
    setLastLevel(level);
    setHistory((previous) => [...previous.slice(1), level]);
  }

  const listening = state === "listening";
  const scrolling = listening && live && !reduceMotion;
  const breathing = listening && !live && !reduceMotion;

  return (
    <div aria-hidden="true" data-state={state} className="relative">
      {state === "working" && (
        <div className="absolute inset-0 flex items-center gap-3 px-1 motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in-0">
          <Skeleton variant="shimmer" className="h-3.5 flex-1" />
          <Skeleton variant="shimmer" className="h-3.5 w-16" />
        </div>
      )}
      <div
        className="flex h-9 items-center justify-between gap-[3px] px-1 transition-opacity duration-200"
        style={listening && live && reduceMotion ? { opacity: 0.45 + level * 0.55 } : undefined}
      >
        {ENVELOPE.map((shape, i) => {
          let scale = shape * 0.35;
          if (listening) scale = scrolling ? Math.max(QUIET_SCALE, Math.min(1, history[i] * (0.6 + shape))) : shape;
          return (
            <span
              key={i}
              className={cn(
                "h-full w-full max-w-1 origin-center rounded-full ease-out motion-reduce:transition-none",
                state === "working"
                  ? "transition-[transform,opacity] duration-300"
                  : "transition-[transform,background-color] duration-100",
                state === "idle" && "bg-muted-foreground/30",
                state === "listening" && "bg-primary",
                state === "working" && "bg-primary opacity-0",
                breathing && "voice-bar-breathing",
              )}
              style={
                breathing
                  ? { animationDelay: `${-i * 0.07}s` }
                  : { transform: state === "working" ? `translateX(${-i * 8}px) scaleY(0.12)` : `scaleY(${scale})` }
              }
            />
          );
        })}
      </div>
    </div>
  );
}
