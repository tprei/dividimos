"use client";

import type { SharedSpendingView } from "@/shell/ui/person-page/person-profile-view";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

export function SpendingSection({
  firstName,
  spending,
  onRetry,
}: {
  firstName: string;
  spending: SharedSpendingView;
  onRetry: () => void;
}) {
  const heading = <h2 className="text-sm font-semibold text-muted-foreground">Gastos juntos</h2>;

  if (spending.status === "loading") {
    return (
      <SectionCard aria-busy="true" className="p-4">
        {heading}
        <div role="status" aria-label="Carregando gastos" className="mt-2">
          <div className="flex h-8 items-center"><Skeleton className="h-6 w-32" /></div>
          <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-24" /></div>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3">
            {[0, 1].map((cell) => (
              <div key={cell}>
                <div className="flex h-4 items-center"><Skeleton className="h-3 w-16" /></div>
                <div className="flex h-5 items-center"><Skeleton className="h-4 w-20" /></div>
              </div>
            ))}
          </div>
        </div>
      </SectionCard>
    );
  }

  if (spending.status === "error") {
    return (
      <SectionCard className="p-4">
        {heading}
        <div className="mt-2 flex items-center justify-between gap-3">
          <p role="alert" className="min-w-0 text-sm text-muted-foreground">{spending.message}</p>
          <Button variant="ghost" className="shrink-0" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      </SectionCard>
    );
  }

  const { expenseCount, totalCents, myShareCents, theirShareCents } = spending.spending;

  if (expenseCount === 0) {
    return (
      <SectionCard className="p-4">
        {heading}
        <p className="mt-1 text-sm text-muted-foreground">Vocês ainda não dividiram nenhuma despesa.</p>
      </SectionCard>
    );
  }

  return (
    <SectionCard className="p-4">
      {heading}
      <Money cents={totalCents} size="lg" className="mt-2 block leading-8" />
      <p className="text-sm text-muted-foreground tabular-nums">
        em {expenseCount} {expenseCount === 1 ? "despesa" : "despesas"}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Sua parte</dt>
          <dd><Money cents={myShareCents} size="sm" /></dd>
        </div>
        <div className="min-w-0">
          <dt title={`Parte de ${firstName}`} className="truncate text-xs text-muted-foreground">Parte de {firstName}</dt>
          <dd><Money cents={theirShareCents} size="sm" /></dd>
        </div>
      </dl>
    </SectionCard>
  );
}
