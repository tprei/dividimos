import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface AmountLineProps {
  label: string;
  cents: number;
  className?: string;
}

export function AmountLine({ label, cents, className }: AmountLineProps) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground", className)}>
      <span className="min-w-0">{label}</span>
      <Money cents={cents} size="sm" className="ml-auto text-foreground" />
    </p>
  );
}
