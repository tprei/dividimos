"use client";

import { useState } from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { displayNames } from "@/people/domain/display-name";
import { UserAvatar } from "@/people/ui/user-avatar";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";
import { SwipeTabs } from "@/shared/ui/swipe-tabs";
import type { MoneyRead } from "@/groups/application/money-read";
import type { GroupSpending, GroupSpendingRow } from "@/ledger/domain/spending";

const VIEWS = [
  { value: "paid", label: "Quem pagou" },
  { value: "used", label: "Quem gastou" },
];

const ptBrCollator = new Intl.Collator("pt-BR", { sensitivity: "base" });

function nameOf(row: GroupSpendingRow): string {
  return row.kind === "user" ? row.user.name : row.displayName;
}

function rowsFor(spending: GroupSpending, view: string) {
  return spending.participants
    .map((row) => ({ row, cents: view === "paid" ? row.paidCents : row.shareCents }))
    .sort((a, b) => b.cents - a.cents || ptBrCollator.compare(nameOf(a.row), nameOf(b.row)));
}

/** What the group spent in total. Who still owes whom stays in the Saldos tab. */
export function GroupSpendingSection({
  spending,
  meId,
  moneyRead,
}: {
  spending: GroupSpending | null | undefined;
  meId: string;
  moneyRead: MoneyRead;
}) {
  const [view, setView] = useState("paid");

  if (!spending) {
    if (spending === null && moneyRead === "ready") return null;

    if (moneyRead === "locked" || moneyRead === "error") {
      return (
        <SectionCard role="region" aria-label="Gastos do grupo" className="p-4">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">Gastos do grupo</p>
            <MoneyReadState status={moneyRead} variant="inline" />
          </div>
        </SectionCard>
      );
    }

    return (
      <SectionCard role="region" aria-label="Gastos do grupo" className="p-4" data-testid="group-spending-loading">
        <div role="status" aria-label="Carregando o total e a divisão por pessoa…">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">Gastos do grupo</p>
            <Skeleton variant="shimmer" className="h-4 w-20 shrink-0" />
          </div>
          <div className="mt-4 divide-y divide-border">
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Skeleton variant="shimmer" className="size-8 shrink-0 rounded-full" />
                <Skeleton variant="shimmer" className="h-4 w-28" />
                <Skeleton variant="shimmer" className="ml-auto h-4 w-16" />
              </div>
            ))}
          </div>
        </div>
      </SectionCard>
    );
  }

  const rows = rowsFor(spending, view);
  const labels = displayNames(
    rows.map(({ row }) => ({ id: row.participantId, name: nameOf(row) })),
    {
      style: "short",
      viewerId: meId,
    },
  );
  const largest = Math.max(1, ...rows.map(({ cents }) => cents));
  const myShare = spending.participants.find((row) => row.participantId === meId)?.shareCents ?? 0;
  const bills = spending.expenseCount === 1 ? "em 1 conta" : `em ${spending.expenseCount} contas`;

  return (
    <SectionCard role="region" aria-label="Gastos do grupo" className="p-4" data-testid="group-spending">
      <dl className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <dt className="text-sm text-muted-foreground">O grupo gastou</dt>
          <dd>
            <Money cents={spending.totalCents} size="lg" />
          </dd>
          <dd className="text-sm text-muted-foreground">{bills}</dd>
        </div>
        <div className="text-right">
          <dt className="text-sm text-muted-foreground">Sua parte</dt>
          <dd>
            <Money cents={myShare} className="text-lg font-bold" />
          </dd>
        </div>
      </dl>
      {spending.expenseCount > 0 && (
        <SwipeTabs aria-label="Ver por" className="mt-4" value={view} onChange={setView} options={VIEWS}>
          <ul className="mt-2">
            {rows.map(({ row, cents }) => (
              <li
                key={`${row.kind}:${row.participantId}`}
                className="flex min-h-11 items-center gap-2.5"
                data-testid={`group-spending-row-${row.participantId}`}
              >
                {row.kind === "user" ? (
                  <UserAvatar
                    id={row.participantId}
                    name={nameOf(row)}
                    avatarUrl={row.user.avatarUrl}
                    isBot={row.user.isBot}
                    size="xs"
                  />
                ) : (
                  <GuestAvatar id={row.participantId} name={nameOf(row)} size="xs" />
                )}
                <span
                  title={nameOf(row)}
                  className="w-18 shrink-0 truncate text-sm font-semibold large-text:w-auto large-text:flex-1"
                >
                  {labels.get(row.participantId)}
                  {row.kind === "guest" && <span className="sr-only"> (convidado)</span>}
                </span>
                <span aria-hidden="true" className="min-w-0 flex-1 large-text:hidden">
                  <span
                    className="block h-2 rounded-full bg-primary"
                    style={{ width: `${(cents / largest) * 100}%` }}
                  />
                </span>
                <Money cents={cents} size="sm" className="min-w-20 text-right" />
              </li>
            ))}
          </ul>
        </SwipeTabs>
      )}
    </SectionCard>
  );
}
