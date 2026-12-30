import type { ComponentProps } from "react";
import { BrandMark } from "@/shared/ui/brand-mark";
import { cn } from "@/shared/ui/cn";

const tones = {
  muted: "bg-muted text-foreground group-hover/pill:bg-muted/70",
  outline: "border border-border/70 bg-background/70 text-foreground group-hover/pill:border-primary/50",
  primary: "bg-primary/15 text-primary-text group-hover/pill:bg-primary/25 group-active/pill:bg-primary/30",
  ghost: "text-muted-foreground group-hover/pill:bg-muted group-hover/pill:text-foreground",
};

export interface PillButtonProps extends Omit<ComponentProps<"button">, "type"> {
  tone?: keyof typeof tones;
  pending?: boolean;
}

/** A 32px action pill inside a 44px button, for rows of small one-tap actions. */
export function PillButton({
  tone = "muted",
  pending = false,
  disabled,
  className,
  children,
  ...props
}: PillButtonProps) {
  return (
    <button
      type="button"
      data-slot="pill-button"
      aria-busy={pending ? true : undefined}
      disabled={disabled || pending}
      className={cn(
        "group/pill inline-flex h-11 max-w-full min-w-11 shrink-0 items-center justify-center outline-none disabled:pointer-events-none disabled:opacity-50 aria-busy:opacity-100",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "inline-flex h-8 max-w-full min-w-8 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap tabular-nums transition-colors group-focus-visible/pill:ring-3 group-focus-visible/pill:ring-ring/50 motion-safe:group-active/pill:scale-[0.97] [&>svg]:size-3.5 [&>svg]:shrink-0",
          tones[tone],
        )}
      >
        {pending && <BrandMark state="working" />}
        {children}
      </span>
    </button>
  );
}
