import { Hash, Users } from "lucide-react";
import { cn } from "@/shared/ui/cn";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

export const SPLIT_MODE_LABELS: Record<AssignmentItemSplitMode, string> = {
  per_unit: "Por unidade",
  shared: "Compartilhado",
};

const modeAppearance = {
  per_unit: { Icon: Hash, ink: "text-info-text", tint: "bg-info-text/7 dark:bg-info-text/10" },
  shared: { Icon: Users, ink: "text-primary-text", tint: "bg-primary/3 dark:bg-primary/10" },
};

export interface SplitModeTagProps {
  mode: AssignmentItemSplitMode;
  variant?: "icon" | "label";
  size?: "sm" | "md";
  tinted?: boolean;
  className?: string;
}

export function SplitModeTag({
  mode,
  variant = "label",
  size = "md",
  tinted = false,
  className,
}: SplitModeTagProps) {
  const { Icon, ink, tint } = modeAppearance[mode];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-bold whitespace-nowrap",
        size === "sm" && "gap-1",
        ink,
        tinted && ["rounded-lg px-1.5", tint],
        className,
      )}
    >
      <Icon aria-hidden="true" className={size === "sm" ? "size-3.5" : "size-4"} strokeWidth={2.25} />
      {variant === "label" && SPLIT_MODE_LABELS[mode]}
    </span>
  );
}
