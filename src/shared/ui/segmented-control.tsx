"use client";

import { useId } from "react";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";

export interface SegmentOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  value: string;
  options: readonly SegmentOption[];
  onChange: (value: string) => void;
  "aria-label": string;
  disabled?: boolean;
  className?: string;
}

export function SegmentedControl({
  value,
  options,
  onChange,
  disabled,
  className,
  "aria-label": label,
}: SegmentedControlProps) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("grid auto-cols-fr grid-flow-col rounded-panel border border-border bg-muted p-0.5", className)}
    >
      {options.map((option) => {
        const selected = value === option.value;
        const optionDisabled = disabled || option.disabled;
        return (
          <label
            key={option.value}
            className={cn(
              "relative flex min-h-11 min-w-[44px] cursor-pointer items-center justify-center rounded-control px-1 py-2 text-center text-sm wrap-break-word transition-colors has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-foreground motion-reduce:transition-none",
              selected
                ? "bg-card font-bold text-card-foreground shadow-sm ring-1 ring-primary-text"
                : "font-semibold text-muted-foreground",
              optionDisabled && "pointer-events-none opacity-50",
            )}
          >
            <input
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              type="radio"
              name={name}
              value={option.value}
              checked={selected}
              disabled={optionDisabled}
              onChange={() => {
                haptics.selectionChanged();
                onChange(option.value);
              }}
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
