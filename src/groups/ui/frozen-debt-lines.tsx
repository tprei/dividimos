import { frozenDebts, type DebtRow } from "@/groups/domain/debts";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

/** What stays open with people who left: shown apart from the balance, because it cannot be paid. */
export function FrozenDebtLines({ debts, className }: { debts: readonly DebtRow[]; className?: string }) {
  return frozenDebts(debts).map((debt) => {
    const owes = debt.direction === "owes";
    return (
      <p
        key={`${debt.counterpartyId}:${debt.direction}`}
        className={cn("flex w-full flex-wrap items-baseline gap-x-2 text-muted-foreground", className)}
      >
        <span className="min-w-0 wrap-break-word">{debt.counterpartyName} saiu do grupo</span>
        <span className="flex items-baseline gap-1">
          {owes ? "você deve" : "te deve"}
          <Money cents={debt.amountCents} size="sm" tone={owes ? "negative" : "positive"} />
        </span>
      </p>
    );
  });
}
