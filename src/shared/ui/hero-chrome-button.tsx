import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

export function HeroChromeButton({
  label,
  align,
  onPhoto = false,
  expanded,
  onClick,
  children,
}: {
  label: string;
  align: "left" | "right";
  onPhoto?: boolean;
  expanded?: boolean;
  onClick?: (element: HTMLButtonElement) => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      onClick={onClick ? (event) => onClick(event.currentTarget) : undefined}
      className={cn(
        "absolute top-3 z-10 size-11 rounded-full backdrop-blur-sm",
        align === "left" ? "left-3" : "right-3",
        onPhoto
          ? "bg-photo-control text-photo-ink hover:bg-photo-control-hover hover:text-photo-ink dark:hover:bg-photo-control-hover"
          : "border border-border bg-card/80 text-foreground hover:bg-card",
      )}
    >
      {children}
    </Button>
  );
}
