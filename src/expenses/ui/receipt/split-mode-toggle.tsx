"use client";

import { useId } from "react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { SPLIT_MODE_LABELS, SplitModeTag } from "@/expenses/ui/split-mode-tag";
import { cn } from "@/shared/ui/cn";

const modes: readonly ClaimMode[] = ["per_unit", "shared"];

const selectedClass: Record<ClaimMode, string> = {
  per_unit: "border-info-text bg-info-text/15",
  shared: "border-primary-text bg-primary/20",
};

export interface SplitModeToggleProps {
  itemName: string;
  value: ClaimMode | null;
  pending: boolean;
  missing: boolean;
  onChange: (mode: ClaimMode) => void;
}

export function SplitModeToggle({ itemName, value, pending, missing, onChange }: SplitModeToggleProps) {
  const groupName = useId();
  const unset = value === null;

  return (
    <div
      role="radiogroup"
      aria-label={`Como dividir ${itemName}`}
      aria-invalid={missing || undefined}
      className="flex shrink-0"
    >
      {modes.map((mode) => {
        const selected = value === mode;
        return (
          <label key={mode} className="group/mode relative flex size-11 cursor-pointer items-center justify-center">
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
              variant="icon"
              className={cn(
                "relative size-8.5 justify-center rounded-full border border-transparent outline-offset-2 transition-colors [&>svg]:size-4.5 group-has-focus-visible/mode:outline-2 group-has-focus-visible/mode:outline-foreground",
                selected && [selectedClass[mode], "border-2 [&>svg]:stroke-[2.75] forced-colors:outline-2"],
                !selected && "text-muted-foreground group-hover/mode:bg-muted",
                unset && "border-dashed border-muted-foreground/75",
                unset && pending && "shimmer bg-muted/60",
                unset && missing && "border-destructive text-destructive-text",
              )}
            />
          </label>
        );
      })}
    </div>
  );
}
