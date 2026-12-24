import { Equal, SlidersHorizontal } from "lucide-react";
import type { SplitMode } from "@/rooms/domain/split-draft";
import { cn } from "@/shared/ui/cn";

const MODE_OPTIONS = [
  { key: "equal", label: "Igual", Icon: Equal },
  { key: "custom", label: "Ajustar", Icon: SlidersHorizontal },
] as const;

export function SplitModeToggle({ value, onChange }: {
  value: SplitMode;
  onChange: (mode: SplitMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Como dividir"
      className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1"
    >
      {MODE_OPTIONS.map(({ key, label, Icon }) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary",
            value === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
          )}
        >
          <Icon
            aria-hidden="true"
            className="size-4"
          />
          {label}
        </button>
      ))}
    </div>
  );
}
