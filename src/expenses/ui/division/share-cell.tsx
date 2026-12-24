"use client";

import { Input } from "@/shared/ui/input";
import { Money } from "@/shared/ui/money";

type ShareCellProps = {
  id: string;
  shareCents: number | null;
  /** Null when the part is worked out instead of typed. */
  text: string | null;
  inputLabel: string;
  onFocus: () => void;
  onTextChange: (value: string) => void;
};

export function ShareCell({ id, shareCents, text, inputLabel, onFocus, onTextChange }: ShareCellProps) {
  if (text === null) {
    if (shareCents === null) return <span id={id} className="text-sm text-muted-foreground">—</span>;
    return (
      <span id={id}>
        <Money cents={shareCents} className="text-sm" />
      </span>
    );
  }
  return (
    <div id={id} className="flex shrink-0 items-center gap-2">
      <Input
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onFocus={onFocus}
        inputMode="decimal"
        aria-label={inputLabel}
        className="h-11 w-24 bg-card text-right font-mono"
      />
      {shareCents === null ? (
        <span className="w-[4.5rem] text-right text-sm text-muted-foreground">—</span>
      ) : (
        <Money cents={shareCents} className="w-[4.5rem] shrink-0 text-right text-sm" />
      )}
    </div>
  );
}
