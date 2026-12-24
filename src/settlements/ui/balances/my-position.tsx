import { CheckCheck } from "lucide-react";
import type { Transfer } from "@/ledger/domain/balances";
import { counterpartyIdOf, type SettlementPerson } from "@/settlements/domain/settlement-people";
import { formatBRL } from "@/shared/kernel/cents";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { Button } from "@/shared/ui/button";

type MyPositionProps = {
  balanceCents: number;
  /** The viewer's one payment in the group, when there is exactly one and it can be done here. */
  only: Transfer | null;
  peopleById: ReadonlyMap<string, SettlementPerson>;
  labels: ReadonlyMap<string, string>;
  meId: string;
  onOpenTransfer: (transfer: Transfer) => void;
};

export function MyPosition({ balanceCents, only, peopleById, labels, meId, onOpenTransfer }: MyPositionProps) {
  if (balanceCents === 0) {
    return (
      <section aria-label="Seu saldo" className="flex items-center gap-2 px-1 text-base font-semibold">
        <CheckCheck className="size-5 text-success-text" aria-hidden="true" />
        Você está em dia
      </section>
    );
  }
  const owes = balanceCents < 0;
  let label = owes ? "Você deve nesse grupo" : "Você tem pra receber";
  let action;
  if (only) {
    const otherId = counterpartyIdOf(only, meId);
    const name = peopleById.get(otherId)?.name ?? "";
    const amount = formatBRL(only.amountCents);
    label = `${owes ? "Você deve pra" : "Você recebe de"} ${labels.get(otherId) ?? name}`;
    action = (
      <Button
        className="px-6"
        aria-label={owes ? `Pagar ${amount} para ${name}` : `Cobrar ${amount} de ${name}`}
        onClick={() => onOpenTransfer(only)}
      >
        {owes ? "Pagar" : "Cobrar"}
      </Button>
    );
  }
  return (
    <AmountHeroCard
      role="region"
      aria-label="Seu saldo"
      label={label}
      cents={Math.abs(balanceCents)}
      tone={owes ? "negative" : "positive"}
      action={action}
      className="p-4"
    />
  );
}
