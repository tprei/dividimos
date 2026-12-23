import { AmountHeroCard, type AmountHeroCardProps } from "@/components/shared/amount-hero-card";
import { Money } from "@/components/shared/money";
import type { Participant } from "@/types/ledger";

interface ExpenseSummaryCardProps {
  totalCents: number;
  date: string;
  /** Who paid, already worded for the viewer: a name, or how many people. */
  paidBy: string;
  /** The viewer's own row, or undefined when they are not in the bill. */
  mine: Participant | undefined;
}

type Headline = Pick<AmountHeroCardProps, "label" | "tone"> & { cents: number };

function headline(mine: Participant | undefined, totalCents: number): Headline {
  if (!mine) return { label: "Total da conta", cents: totalCents, tone: "neutral" };
  const lentCents = mine.paidCents - mine.shareCents;
  if (lentCents > 0) return { label: "Você adiantou", cents: lentCents, tone: "positive" };
  return { label: "Sua parte", cents: mine.shareCents, tone: lentCents < 0 ? "negative" : "neutral" };
}

export function ExpenseSummaryCard({ totalCents, date, paidBy, mine }: ExpenseSummaryCardProps) {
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
    />
  );
}
