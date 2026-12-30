import { Minus } from "lucide-react";
import { cn } from "@/shared/ui/cn";

interface MinusButtonProps {
  label: string;
  className?: string;
  onClick: () => void;
}

export function MinusButton({ label, className, onClick }: MinusButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "group/step relative z-10 flex size-11 shrink-0 items-center justify-center outline-none",
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-foreground transition-colors group-hover/step:bg-muted-foreground/20 group-focus-visible/step:ring-3 group-focus-visible/step:ring-ring/50 motion-safe:group-active/step:scale-95">
        <Minus aria-hidden="true" className="size-4.5" strokeWidth={2.5} />
      </span>
    </button>
  );
}
