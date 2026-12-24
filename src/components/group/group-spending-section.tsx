"use client";

import { useMemo } from "react";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { MoneyReadState } from "@/components/shared/money-read-state";
import { Chip } from "@/components/ui/chip";
import { Money } from "@/components/shared/money";
import { Skeleton } from "@/components/shared/skeleton";
import { UserAvatar } from "@/components/shared/user-avatar";
import type { MoneyRead } from "@/groups/application/money-read";
import type { GroupSpending, GroupSpendingRow } from "@/ledger/domain/spending";

const ptBrCollator = new Intl.Collator("pt-BR", { sensitivity: "base" });

export function GroupSpendingSection({
  spending,
  meId,
  moneyRead,
}: {
  spending: GroupSpending | null | undefined;
  meId: string;
  moneyRead: MoneyRead;
}) {
  const rows = useMemo(
    () =>
      spending
        ? [...spending.participants].sort((a, b) => {
            const aName = a.kind === "user" ? a.user.name : a.displayName;
            const bName = b.kind === "user" ? b.user.name : b.displayName;
            return (
              b.shareCents - a.shareCents ||
              ptBrCollator.compare(aName, bName) ||
              (a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0)
            );
          })
        : [],
    [spending],
  );

  if (!spending) {
    if (spending === null && moneyRead === "ready") return null;

    if (moneyRead === "locked" || moneyRead === "error") {
      return (
        <section aria-label="Gastos do grupo" className="rounded-2xl border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">Gastos do grupo</p>
            <MoneyReadState status={moneyRead} variant="inline" />
          </div>
        </section>
      );
    }

    return (
      <section aria-label="Gastos do grupo" className="rounded-2xl border bg-card p-4">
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
      </section>
    );
  }

  return (
    <section aria-label="Gastos do grupo" className="rounded-2xl border bg-card p-4" data-testid="group-spending">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Gastos do grupo</p>
        </div>
        <Money cents={spending.totalCents} className="shrink-0 text-base" label="Total gasto no grupo" />
      </div>

      <div className="mt-4 divide-y divide-border">
        {rows.map((row: GroupSpendingRow) => {
          const name = row.kind === "user" ? row.user.name : row.displayName;
          const displayName = row.kind === "user" && row.participantId === meId ? "Você" : name;
          return (
            <div
              key={`${row.kind}:${row.participantId}`}
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
              data-testid={`group-spending-row-${row.participantId}`}
            >
              {row.kind === "user" ? (
                <UserAvatar
                  id={row.participantId}
                  name={name}
                  avatarUrl={row.user.avatarUrl}
                  isBot={row.user.isBot}
                  size="sm"
                />
              ) : (
                <GuestAvatar id={row.participantId} name={name} size="sm" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <p title={displayName} className="truncate text-sm font-semibold">{displayName}</p>
                  {row.kind === "guest" && <Chip tone="guest">Convidado</Chip>}
                </div>
              </div>
              <Money cents={row.shareCents} className="text-sm" label={`${displayName}: gasto compartilhado`} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
