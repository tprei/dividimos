import type { ReactNode } from "react";
import { AmountHeroCard, type AmountHeroCardProps } from "@/shared/ui/amount-hero-card";
import { Money } from "@/shared/ui/money";
import type { OwnPart } from "@/expenses/domain/expense-attribution";

interface ExpenseSummaryCardProps {
  totalCents: number;
  date: string;
  paidBy: string;
  mine: OwnPart | undefined;
  payment?: ReactNode;
}

type Headline = Pick<AmountHeroCardProps, "label" | "tone"> & { cents: number };

function headline(mine: OwnPart | undefined, totalCents: number): Headline {
  if (!mine) return { label: "Total da conta", cents: totalCents, tone: "neutral" };
  const lentCents = mine.paidCents - mine.shareCents;
  if (lentCents > 0) return { label: "Você adiantou", cents: lentCents, tone: "positive" };
  return { label: "Sua parte", cents: mine.shareCents, tone: lentCents < 0 ? "negative" : "neutral" };
}

export function ExpenseSummaryCard({ totalCents, date, paidBy, mine, payment }: ExpenseSummaryCardProps) {
  const total = { label: "Total da conta", value: <Money cents={totalCents} size="sm" /> };
  return (
    <AmountHeroCard
      role="region"
      aria-label="Resumo da conta"
      {...headline(mine, totalCents)}
      className="p-4"
      details={[
        ...(mine ? [total] : []),
        { label: "Quem pagou", value: <span title={paidBy}>{paidBy}</span> },
        { label: "Data", value: date },
      ]}
      footer={payment}
    />
  );
}
