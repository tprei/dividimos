import { formatBRL } from "@/shared/kernel/cents";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { cn } from "@/shared/ui/cn";

export interface QuantityPriceProps {
  quantity: number;
  unitPriceCents: number;
  className?: string;
}

export function QuantityPrice({ quantity, unitPriceCents, className }: QuantityPriceProps) {
  return (
    <span className={cn("whitespace-nowrap text-muted-foreground tabular-nums", className)}>
      {`${formatExpenseQuantity(quantity as ExpenseQuantity)} × ${formatBRL(unitPriceCents)}`}
    </span>
  );
}
