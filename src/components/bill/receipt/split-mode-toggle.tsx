"use client";

import { useId } from "react";
import { SPLIT_MODE_LABELS, SplitModeTag } from "@/components/shared/split-mode-tag";
import { cn } from "@/lib/utils";
import type { AssignmentItemSplitMode } from "@/types/assignment-room";

const modes: readonly AssignmentItemSplitMode[] = ["per_unit", "shared"];

export interface SplitModeToggleProps {
  itemName: string;
  value: AssignmentItemSplitMode | null;
  pending: boolean;
  onChange: (mode: AssignmentItemSplitMode) => void;
}

export function SplitModeToggle({ itemName, value, pending, onChange }: SplitModeToggleProps) {
  const groupName = useId();
  const unset = value === null;

  return (
    <div role="radiogroup" aria-label={`Como dividir ${itemName}`} className="relative inline-flex px-0.5 align-middle">
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 inset-y-1 rounded-xl border bg-card",
          unset ? "border-dashed border-muted-foreground/75" : "border-border",
          unset && pending && "motion-safe:bg-linear-to-r motion-safe:from-card motion-safe:via-muted motion-safe:to-card motion-safe:bg-size-[200%_100%] motion-safe:[animation:shimmer_1.8s_ease-in-out_2]",
        )}
      />
      {modes.map((mode) => {
        const selected = value === mode;
        return (
          <label key={mode} className="group/mode relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
            <input
              type="radio"
              name={groupName}
              value={mode}
              aria-label={SPLIT_MODE_LABELS[mode]}
              checked={selected}
              onChange={() => onChange(mode)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
            <SplitModeTag
              mode={mode}
              variant={selected ? "label" : "icon"}
              tinted={selected}
              className={cn(
                "min-h-7.5 justify-center rounded-lg text-sm outline-offset-1 group-has-focus-visible/mode:outline-2 group-has-focus-visible/mode:outline-foreground",
                selected ? "px-2.5 forced-colors:outline-1" : "w-8 group-hover/mode:bg-muted",
              )}
            />
          </label>
        );
      })}
    </div>
  );
}
