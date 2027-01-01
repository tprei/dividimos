"use client";

import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Money } from "@/shared/ui/money";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PayerAttribution } from "@/expenses/domain/expense-attribution";
import { cn } from "@/shared/ui/cn";
import { SectionHeading } from "@/shared/ui/section-heading";
import type { ExpensePeople } from "./use-expense-people";

interface ExpensePayersProps {
  payers: PayerAttribution[];
  personAt: ExpensePeople["personAt"];
  historical?: boolean;
}

export function ExpensePayers({ payers, personAt, historical = false }: ExpensePayersProps) {
  if (payers.length === 0) return null;
  return (
    <section className={historical ? undefined : "mt-6"}>
      <SectionHeading title="Quem pagou" />
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
        {payers.map((payer) => {
          const { id, name, avatarUrl, isGuest } = personAt(payer.participantIndex);
          return (
            <li key={payer.participantIndex} className="flex min-h-11 items-center gap-3 px-3 py-2.5">
              {isGuest ? (
                <GuestAvatar id={id} name={name} size="xs" />
              ) : (
                <UserAvatar id={id} name={name} avatarUrl={avatarUrl} size="xs" />
              )}
              <span title={name} className="min-w-0 flex-1 truncate text-sm font-semibold">
                {name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {Math.round(payer.basisPoints / 100)}%
              </span>
              <Money
                cents={payer.amountCents}
                className={cn("shrink-0 text-sm font-semibold", historical && "text-muted-foreground")}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
