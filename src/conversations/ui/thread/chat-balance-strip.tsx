import type { ComponentProps, ReactNode } from "react";
import { netDebtCents, type DebtRow } from "@/groups/domain/debts";
import { FrozenDebtLines } from "@/groups/ui/frozen-debt-lines";
import { Money } from "@/shared/ui/money";
import { cn } from "@/shared/ui/cn";

/** The band under a chat header that carries the balance or what stands in for it. */
function ChatStrip({ className, ...props }: ComponentProps<"div">) {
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
  owedLabel: string;
  action?: ReactNode;
  /** The viewer's balance rows; what is frozen with people who left is shown apart from the rest. */
  debts: readonly DebtRow[];
  /** Takes the balance's place while it cannot be read. `action` stays mounted, so a payment opened from it is not lost. */
  unread: ReactNode;
  className?: string;
}

export function ChatBalanceStrip({ owedLabel, action, debts, unread, className }: ChatBalanceStripProps) {
  const frozen = debts.filter((debt) => debt.counterpartyDeparted);
  const openCents = netDebtCents(debts.filter((debt) => !debt.counterpartyDeparted));
  const owed = openCents > 0;
  return (
    <ChatStrip
      hidden={unread === null && openCents === 0 && frozen.length === 0}
      className={cn("[&[hidden]]:hidden", className)}
    >
      {unread}
      {unread === null && openCents !== 0 && (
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
      {unread === null && (
        <FrozenDebtLines debts={frozen} className="justify-center text-center text-xs [&_span]:text-xs" />
      )}
    </ChatStrip>
  );
}
