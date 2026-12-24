import type { ComponentProps } from "react";
import { cn } from "@/shared/ui/cn";

export interface ChoiceChipProps extends Omit<ComponentProps<"button">, "type"> {
  selected: boolean;
  /** "sm" draws a 36px pill so four fit a dialog row; the button stays 44px tall. */
  size?: "sm" | "md";
}

/** A one-tap answer pill: amber when it holds the current value. */
export function ChoiceChip({ selected, size = "md", className, children, ...props }: ChoiceChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-slot="choice-chip"
      className={cn(
        "group/chip inline-flex h-11 min-w-11 items-center justify-center outline-none disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "inline-flex w-full items-center justify-center gap-1.5 rounded-full border font-semibold whitespace-nowrap transition-colors group-focus-visible/chip:ring-3 group-focus-visible/chip:ring-ring/50 motion-safe:group-active/chip:scale-[0.97]",
          size === "sm" ? "h-9 px-2.5 text-xs" : "h-11 px-4 text-sm",
          selected
            ? "border-primary bg-primary text-primary-foreground shadow-sm"
            : "border-primary/25 bg-card text-foreground group-hover/chip:border-primary/50",
        )}
      >
        {children}
      </span>
    </button>
  );
}
