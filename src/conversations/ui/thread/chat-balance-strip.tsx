import type { ComponentProps, ReactNode } from "react";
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
  departedLabel?: string;
}

export function ChatBalanceStrip({ netCents, owedLabel, action, departedLabel }: ChatBalanceStripProps) {
  const owed = netCents > 0;
  return (
    <ChatStrip hidden={netCents === 0} className="[&[hidden]]:hidden">
      <p
        className={cn(
          "flex min-w-0 items-baseline gap-1 text-xs font-semibold",
          owed ? "text-success-text" : "text-destructive-text",
        )}
      >
        <span className="truncate">{owed ? owedLabel : "Você deve"}</span>
        <Money cents={Math.abs(netCents)} size="sm" className="text-xs" />
      </p>
      {action}
      {departedLabel && <p className="w-full text-center text-xs text-muted-foreground">{departedLabel}</p>}
    </ChatStrip>
  );
}
