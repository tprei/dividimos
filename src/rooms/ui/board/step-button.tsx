import { Minus, Plus } from "lucide-react";
import { cn } from "@/shared/ui/cn";

interface StepButtonProps {
  kind: "minus" | "plus";
  label: string;
  small?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
}

export function StepButton({ kind, label, small = false, disabled = false, className, onClick }: StepButtonProps) {
  const Icon = kind === "minus" ? Minus : Plus;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group/step relative z-10 flex size-11 shrink-0 items-center justify-center outline-none disabled:opacity-40",
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-full bg-muted text-foreground transition-colors group-enabled/step:group-hover/step:bg-muted-foreground/20 group-focus-visible/step:ring-3 group-focus-visible/step:ring-ring/50 motion-safe:group-enabled/step:group-active/step:scale-95",
          small ? "size-9" : "size-10",
        )}
      >
        <Icon aria-hidden="true" className={small ? "size-4" : "size-4.5"} strokeWidth={2.5} />
      </span>
    </button>
  );
}
