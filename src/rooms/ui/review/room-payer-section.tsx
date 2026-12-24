"use client";

import { useId } from "react";
import { GuestPayerNotice, PayerSplit, type PayerSplitProps } from "@/expenses/ui/division/payer-split";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

interface RoomPayerSectionProps extends PayerSplitProps {
  totalCents: number;
  /** What the total carries beyond the items, e.g. "com serviço"; null for a plain total. */
  totalNote: string | null;
}

/** "Quem pagou": the ways of splitting a payment, or a plain statement when only one person could have paid. */
export function RoomPayerSection({ totalCents, totalNote, ...split }: RoomPayerSectionProps) {
  const titleId = useId();
  const sole = split.payers.length === 1 ? split.payers[0] : null;
  const totalLabel = totalNote ? `Total ${totalNote}` : "Total";

  return (
    <section aria-labelledby={titleId} className="space-y-1.5">
      <div className={cn("flex items-baseline justify-between gap-3 px-1", sole && "sr-only")}>
        <h2 id={titleId} className="text-xs font-semibold text-muted-foreground">
          Quem pagou
        </h2>
        {!sole && (
          <p className="flex items-baseline gap-1.5 text-xs text-muted-foreground split-typing:hidden">
            {totalLabel}
            <Money cents={totalCents} className="text-sm text-foreground" />
          </p>
        )}
      </div>
      {sole ? (
        <div className="space-y-2">
          <div className="flex min-h-14 items-center gap-3 rounded-panel bg-muted px-3 py-2">
            <UserAvatar id={sole.id} name={sole.name} avatarUrl={sole.avatarUrl} size="sm" />
            <p className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold" title={sole.name}>
                {sole.label} pagou
              </span>
              {totalNote && <span className="block text-xs text-muted-foreground">{totalLabel}</span>}
            </p>
            <Money cents={totalCents} className="shrink-0 text-base" />
          </div>
          {split.hasGuests && <GuestPayerNotice />}
        </div>
      ) : (
        <PayerSplit {...split} />
      )}
    </section>
  );
}
