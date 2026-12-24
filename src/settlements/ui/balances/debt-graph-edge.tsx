"use client";

import { animate, motion, type Transition } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import type { DebtEdge } from "@/ledger/domain/balances";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import { TARGET_SIZE, getCurvedPath, getLabelPosition } from "./debt-graph-geometry";
import { selectable } from "./debt-graph-selectable";

const CROSSFADE_SECONDS = 1.2;
const PATH_DRAW_SECONDS = 0.8;

export type EdgeAnimationMode = "crossfade" | "instant" | "draw";

interface GraphEdgeProps {
  edge: DebtEdge;
  fromPos: { x: number; y: number };
  toPos: { x: number; y: number };
  hasReverse: boolean;
  highlighted: boolean;
  fading: boolean;
  dimmed: boolean;
  mode: EdgeAnimationMode;
  label: string;
  onActivate?: () => void;
}

export function GraphEdge({
  edge,
  fromPos,
  toPos,
  hasReverse,
  highlighted,
  fading,
  dimmed,
  mode,
  label,
  onActivate,
}: GraphEdgeProps) {
  const [renderedCents, setRenderedCents] = useState(edge.amountCents);
  const tweenedCents = useRef(edge.amountCents);

  useEffect(() => {
    const from = tweenedCents.current;
    if (from === edge.amountCents) return;
    const settle = (latest: number) => {
      const rounded = Math.round(latest);
      tweenedCents.current = rounded;
      setRenderedCents(rounded);
    };
    const controls = animate(from, edge.amountCents, {
      duration: mode === "crossfade" ? CROSSFADE_SECONDS : 0,
      ease: "easeInOut",
      onUpdate: settle,
      onComplete: () => settle(edge.amountCents),
    });
    return () => controls.stop();
  }, [edge.amountCents, mode]);

  const pathD = getCurvedPath(fromPos, toPos);
  const labelPos = getLabelPosition(fromPos, toPos, hasReverse);
  const strokeColor = highlighted
    ? "var(--color-success)"
    : fading
      ? "var(--color-destructive)"
      : "var(--color-primary)";
  const markerId = highlighted
    ? "arrow-success"
    : fading
      ? "arrow-destructive"
      : dimmed
        ? "arrow-muted"
        : "arrow-primary";
  const targetOpacity = fading ? 0.4 : dimmed ? 0.15 : 1;
  const labelTone = highlighted
    ? "text-success-text"
    : fading
      ? "text-muted-foreground"
      : "text-primary-text";
  const transition: Transition =
    mode === "crossfade"
      ? { duration: CROSSFADE_SECONDS, ease: "easeInOut" }
      : mode === "instant"
        ? { duration: 0 }
        : { type: "spring", stiffness: 300, damping: 25 };

  return (
    <motion.g
      initial={mode === "instant" ? false : { opacity: 0 }}
      animate={{ opacity: targetOpacity }}
      exit={mode === "crossfade" ? { opacity: 0, scale: 0.55 } : { opacity: 0 }}
      transition={transition}
      {...(onActivate ? selectable(label, onActivate) : {})}
    >
      {onActivate && (
        <rect
          x={labelPos.x - TARGET_SIZE / 2}
          y={labelPos.y - TARGET_SIZE / 2}
          width={TARGET_SIZE}
          height={TARGET_SIZE}
          fill="transparent"
        />
      )}
      <motion.path
        d={pathD}
        fill="none"
        stroke={strokeColor}
        strokeWidth={highlighted ? 2.5 : fading ? 2 : 1.75}
        strokeLinecap="round"
        strokeDasharray={fading ? "6 4" : undefined}
        markerEnd={`url(#${markerId})`}
        initial={mode === "instant" ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        exit={mode === "draw" ? { pathLength: 0 } : undefined}
        transition={
          mode === "crossfade"
            ? { duration: PATH_DRAW_SECONDS, ease: "easeInOut" }
            : mode === "instant"
              ? { duration: 0 }
              : { duration: 0.4, ease: "easeOut" }
        }
      />
      {!dimmed && (
        <motion.foreignObject
          initial={false}
          animate={{ x: labelPos.x - 28, y: labelPos.y - 10 }}
          width={56}
          height={20}
          transition={transition}
          className="overflow-visible"
        >
          <motion.div
            className={cn(
              "flex items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums bg-card border border-border shadow-sm whitespace-nowrap",
              labelTone,
            )}
            initial={mode === "crossfade" ? { opacity: 0, scale: 0.6 } : false}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.4 }}
            transition={transition}
          >
            {formatBRL(renderedCents)}
          </motion.div>
        </motion.foreignObject>
      )}
    </motion.g>
  );
}
