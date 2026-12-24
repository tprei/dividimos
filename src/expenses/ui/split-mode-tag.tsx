import { Hash, Users } from "lucide-react";
import { cn } from "@/shared/ui/cn";
import type { ClaimMode } from "@/expenses/domain/claim-mode";

export const SPLIT_MODE_LABELS: Record<ClaimMode, string> = {
  per_unit: "Por unidade",
  shared: "Compartilhado",
};

const modeAppearance = {
  per_unit: { Icon: Hash, ink: "text-info-text" },
  shared: { Icon: Users, ink: "text-primary-text" },
};

export interface SplitModeTagProps {
  mode: ClaimMode;
  variant?: "icon" | "label";
  className?: string;
}

export function SplitModeTag({ mode, variant = "label", className }: SplitModeTagProps) {
  const { Icon, ink } = modeAppearance[mode];
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-bold whitespace-nowrap", ink, className)}>
      <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={2.25} />
      {variant === "label" && SPLIT_MODE_LABELS[mode]}
    </span>
  );
}
