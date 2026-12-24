import type { ComponentProps, ReactNode } from "react";
import { netDebtCents, type DebtRow } from "@/groups/domain/debts";
import { FrozenDebtLines } from "@/groups/ui/frozen-debt-lines";
import { Money } from "@/shared/ui/money";
import { cn } from "@/shared/ui/cn";

/** The band under a chat header that carries the balance or what stands in for it. */
export function ChatStrip({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn(
        "flex min-h-8 shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 border-y border-border bg-muted/40 px-4 py-1",
        className,
      )}
    />
  );
}

interface ChatBalanceStripProps {
  netCents: number;
  owedLabel: string;
  action?: ReactNode;
  /** The rows behind `netCents`; what is frozen with people who left is shown apart from it. */
  debts: readonly DebtRow[];
}

export function ChatBalanceStrip({ netCents, owedLabel, action, debts }: ChatBalanceStripProps) {
  const frozen = debts.filter((debt) => debt.counterpartyDeparted);
  const openCents = netCents - netDebtCents(frozen);
  const owed = openCents > 0;
  return (
    <ChatStrip hidden={openCents === 0 && frozen.length === 0} className="[&[hidden]]:hidden">
      {openCents !== 0 && (
        <p
          className={cn(
            "flex min-w-0 items-baseline gap-1 text-xs font-semibold",
            owed ? "text-success-text" : "text-destructive-text",
          )}
        >
          <span className="truncate">{owed ? owedLabel : "Você deve"}</span>
          <Money cents={Math.abs(openCents)} size="sm" className="text-xs" />
        </p>
      )}
      {action}
      <FrozenDebtLines debts={frozen} className="justify-center text-center text-xs [&_span]:text-xs" />
    </ChatStrip>
  );
}
