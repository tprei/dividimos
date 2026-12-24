import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { formatChatTime } from "@/conversations/ui/thread/chat-rail-row";
import { Money } from "@/shared/ui/money";
import { cn } from "@/shared/ui/cn";
import type { GroupEvent } from "@/conversations/domain/message";
import { eventTitle, eventTotalCents } from "@/conversations/domain/event-payload";

export function CardTime({ at }: { at: string }) {
  return (
    <time dateTime={at} className="shrink-0 text-2xs leading-4 tabular-nums text-muted-foreground">
      {formatChatTime(at)}
    </time>
  );
}

const EXPENSE_VERBS: Record<string, string> = {
  expense_created: "adicionou",
  expense_deleted: "apagou",
  expense_restored: "restaurou",
};

interface EventExpenseCardProps {
  event: GroupEvent;
  actorName: string;
  copy: string;
  myShareCents?: number;
}

export function EventExpenseCard({ event, actorName, copy, myShareCents }: EventExpenseCardProps) {
  const totalCents = eventTotalCents(event);
  const deleted = event.kind === "expense_deleted";
  const verb = EXPENSE_VERBS[event.kind];
  const meta = verb && actorName ? `${actorName} ${verb}` : copy;
  const title = eventTitle(event);
  const card = (
    <div
      className={cn(
        "rounded-panel border border-dashed border-border bg-card px-3 py-2 transition-colors",
        !deleted && "hover:bg-muted/40",
      )}
      data-testid="event-expense-card"
    >
      <div className="flex items-center gap-2">
        <ReceiptText aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
        <p
          title={title}
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-semibold",
            deleted && "text-muted-foreground line-through",
          )}
        >
          {title}
        </p>
        {totalCents !== null && <Money cents={totalCents} size="sm" />}
      </div>
      <div className="mt-0.5 flex items-baseline gap-2 pl-6">
        <p title={meta} className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {meta}
        </p>
        {myShareCents !== undefined && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Sua parte <Money cents={myShareCents} size="sm" className="text-xs text-foreground" />
          </span>
        )}
        <CardTime at={event.createdAt} />
      </div>
    </div>
  );

  return event.expenseId && !deleted ? (
    <Link
      href={`/app/bill/${event.expenseId}`}
      className="block rounded-panel outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {card}
    </Link>
  ) : (
    card
  );
}
