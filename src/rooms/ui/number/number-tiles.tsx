import type { CSSProperties } from "react";
import { ROOM_NUMBER_LENGTH } from "@/rooms/domain/room-number";
import { cn } from "@/shared/ui/cn";
import styles from "./number-tiles.module.css";

const TILE =
  "flex aspect-square items-center justify-center rounded-control text-4xl leading-none font-extrabold tabular-nums";
const TONES = {
  whole: "bg-primary text-primary-foreground",
  found: "bg-success text-success-foreground",
  wrong: "bg-destructive/15 text-destructive-text",
};

export interface NumberTilesProps {
  digits: string;
  /** Whether a room answers to this number. */
  verdict?: "found" | "wrong" | null;
}

/** The number of a room in its four boxes, where the host reads it out and where somebody types it. */
export function NumberTiles({ digits, verdict = null }: NumberTilesProps) {
  const whole = digits.length === ROOM_NUMBER_LENGTH;
  return (
    <p className={cn("grid grid-cols-4 gap-2", verdict === "wrong" && styles.shake)}>
      <span className="sr-only">{digits}</span>
      {Array.from({ length: ROOM_NUMBER_LENGTH }, (_, index) => (
        <span
          key={`${whole}-${index}`}
          aria-hidden="true"
          style={{ "--tile": index } as CSSProperties}
          className={cn(
            TILE,
            whole && TONES[verdict ?? "whole"],
            whole && verdict !== "wrong" && styles.turn,
            !whole && "border-2 bg-card",
            !whole && (index < digits.length ? "border-muted-foreground" : "border-border"),
            index === digits.length && "border-primary",
          )}
        >
          {digits[index]}
        </span>
      ))}
    </p>
  );
}
