import type { CSSProperties } from "react";
import { LETTERS_PER_WORD, type TypedWord } from "@/rooms/domain/room-words";
import { cn } from "@/shared/ui/cn";
import styles from "./word-tiles.module.css";

const ROW = "grid grid-cols-5 gap-1.5";
const TILE = "flex aspect-square items-center justify-center rounded-control text-2xl leading-none font-extrabold uppercase";
const TONES = {
  found: "bg-success text-success-foreground",
  wrong: "bg-destructive/15 text-destructive-text",
};

export interface WordTilesProps {
  value: TypedWord;
  /** Marks where the next letter lands. */
  active?: boolean;
  /** Whether a room answers to these words. */
  verdict?: "found" | "wrong" | null;
}

/** One word of a room in its five boxes. The rest of it fills in once the letters typed can be no other word. */
export function WordTiles({ value: { letters, word }, active = false, verdict = null }: WordTilesProps) {
  if (word === null) {
    return (
      <div aria-hidden="true" className={ROW}>
        {Array.from({ length: LETTERS_PER_WORD }, (_, index) => (
          <span
            key={index}
            className={cn(
              TILE,
              "border-2 bg-card",
              index < letters.length ? "border-muted-foreground" : "border-border",
              active && index === letters.length && "border-primary",
            )}
          >
            {letters[index]}
          </span>
        ))}
      </div>
    );
  }
  return (
    <p className={cn(ROW, verdict === "wrong" && styles.shake)}>
      <span className="sr-only">{word}</span>
      {Array.from(word, (letter, index) => (
        <span
          key={`${word}-${index}`}
          aria-hidden="true"
          style={{ "--tile": index } as CSSProperties}
          className={cn(
            TILE,
            verdict !== "wrong" && styles.turn,
            verdict === null ? "bg-primary text-primary-foreground" : TONES[verdict],
          )}
        >
          {letter}
        </span>
      ))}
    </p>
  );
}
