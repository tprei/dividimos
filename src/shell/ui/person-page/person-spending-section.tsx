"use client";

import type { ReactNode } from "react";
import type { SharedSpending } from "@/ledger/domain/spending";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

export type SharedSpendingView =
  { status: "loading" } | { status: "error"; message: string } | { status: "ready"; spending: SharedSpending };

export interface SpendingSectionProps {
  firstName: string;
  spending: SharedSpendingView;
  onRetry: () => void;
}

const factsClass = "mt-2 grid grid-cols-3 gap-3 large-text:grid-cols-1";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt title={label} className="truncate text-xs text-muted-foreground">
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

function SpendingContent({ firstName, spending, onRetry }: SpendingSectionProps) {
  if (spending.status === "loading") {
    return (
      <div role="status" aria-label="Carregando gastos" className={factsClass}>
        {[0, 1, 2].map((fact) => (
          <div key={fact}>
            <div className="flex h-4 items-center">
              <Skeleton className="h-3 w-16 max-w-full" />
            </div>
            <div className="flex h-6 items-center">
              <Skeleton className="h-4 w-20 max-w-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (spending.status === "error") {
    return (
      <div className="mt-1 flex items-center justify-between gap-3">
        <p role="alert" className="min-w-0 text-sm text-muted-foreground">
          {spending.message}
        </p>
        <Button variant="ghost" className="shrink-0" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const { expenseCount, totalCents, myShareCents, theirShareCents } = spending.spending;
  if (expenseCount === 0) {
    return <p className="mt-1 text-sm text-muted-foreground">Vocês ainda não dividiram nenhuma conta.</p>;
  }
  return (
    <dl className={factsClass}>
      <Fact label={expenseCount === 1 ? "1 conta" : `${expenseCount} contas`}>
        <Money cents={totalCents} size="sm" />
      </Fact>
      <Fact label="Sua parte">
        <Money cents={myShareCents} size="sm" />
      </Fact>
      <Fact label={`Parte de ${firstName}`}>
        <Money cents={theirShareCents} size="sm" />
      </Fact>
    </dl>
  );
}

export function SpendingSection(props: SpendingSectionProps) {
  return (
    <SectionCard aria-busy={props.spending.status === "loading" || undefined} className="p-4">
      <h2 className="text-sm font-semibold text-muted-foreground">Gastos juntos</h2>
      <SpendingContent {...props} />
    </SectionCard>
  );
}
