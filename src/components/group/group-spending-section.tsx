"use client";

import { useState } from "react";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { Money } from "@/components/shared/money";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SectionCard } from "@/components/ui/section-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { displayNames } from "@/lib/people";
import type { GroupSpending, GroupSpendingRow } from "@/types/ledger";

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
}: {
  spending: GroupSpending | null | undefined;
  meId: string;
}) {
  const [view, setView] = useState("paid");

  if (spending === null) return null;

  if (spending === undefined) {
    return (
      <SectionCard role="region" aria-label="Gastos do grupo" className="p-4" data-testid="group-spending-loading">
        <p className="text-sm font-semibold">Gastos do grupo</p>
        <p className="mt-1 text-xs text-muted-foreground">Carregando o total e a divisão por pessoa…</p>
      </SectionCard>
    );
  }

  const rows = rowsFor(spending, view);
  const labels = displayNames(rows.map(({ row }) => ({ id: row.participantId, name: nameOf(row) })), {
    style: "short",
    viewerId: meId,
  });
  const largest = Math.max(1, ...rows.map(({ cents }) => cents));
  const myShare = spending.participants.find((row) => row.participantId === meId)?.shareCents ?? 0;
  const bills = spending.expenseCount === 1 ? "em 1 conta" : `em ${spending.expenseCount} contas`;

  return (
    <SectionCard role="region" aria-label="Gastos do grupo" className="p-4" data-testid="group-spending">
      <dl className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <dt className="text-sm text-muted-foreground">O grupo gastou</dt>
          <dd><Money cents={spending.totalCents} size="lg" /></dd>
          <dd className="text-sm text-muted-foreground">{bills}</dd>
        </div>
        <div className="text-right">
          <dt className="text-sm text-muted-foreground">Sua parte</dt>
          <dd><Money cents={myShare} className="text-lg font-bold" /></dd>
        </div>
      </dl>
      {spending.expenseCount > 0 && (
        <>
          <SegmentedControl aria-label="Ver por" className="mt-4" value={view} onChange={setView} options={VIEWS} />
          <ul className="mt-2">
            {rows.map(({ row, cents }) => (
              <li
                key={`${row.kind}:${row.participantId}`}
                className="flex min-h-11 items-center gap-2.5"
                data-testid={`group-spending-row-${row.participantId}`}
              >
                {row.kind === "user" ? (
                  <UserAvatar id={row.participantId} name={nameOf(row)} avatarUrl={row.user.avatarUrl} isBot={row.user.isBot} size="xs" />
                ) : (
                  <GuestAvatar id={row.participantId} name={nameOf(row)} size="xs" />
                )}
                <span title={nameOf(row)} className="w-18 shrink-0 truncate text-sm font-semibold large-text:w-auto large-text:flex-1">
                  {labels.get(row.participantId)}
                  {row.kind === "guest" && <span className="sr-only"> (convidado)</span>}
                </span>
                <span aria-hidden="true" className="min-w-0 flex-1 large-text:hidden">
                  <span className="block h-2 rounded-full bg-primary" style={{ width: `${(cents / largest) * 100}%` }} />
                </span>
                <Money cents={cents} size="sm" className="min-w-20 text-right" />
              </li>
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
}
