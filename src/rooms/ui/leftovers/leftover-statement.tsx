import type { ReactNode } from "react";
import { ComputedAmount } from "@/expenses/ui/division/computed-amount";
import { leftoverSplitLead } from "@/rooms/domain/room-notices";
import type { LeftoverSplit } from "@/rooms/ui/leftovers/use-leftover-split";
import { formatBRL } from "@/shared/kernel/cents";

function Statement({ shown, spoken }: { shown: ReactNode; spoken: string }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">{shown}</p>
      <p aria-live="polite" className="sr-only">{spoken}</p>
    </>
  );
}

/** What each person will pay, or what is still missing to know it. */
export function LeftoverStatement({ split }: { split: LeftoverSplit }) {
  const { checked, chosen, leftovers, people, preview } = split;
  if (checked.length === 0 || chosen.length === 0) {
    const spoken = checked.length === 0 ? "Marque pelo menos um item." : "Escolha quem divide.";
    return <Statement shown={<span className="font-semibold text-foreground">{spoken}</span>} spoken={spoken} />;
  }
  if (!preview.ok) {
    const spoken = "Não foi possível calcular a divisão.";
    return <Statement shown={<span className="font-semibold text-destructive-text">{spoken}</span>} spoken={spoken} />;
  }
  const lead = leftoverSplitLead(checked.length, leftovers.length);
  const { perPersonCents, explanation } = preview.value;
  return (
    <Statement
      shown={
        <>
          <span className="block">{lead}</span>
          <ComputedAmount size="lg" cents={perPersonCents} explanation={explanation} label="Por pessoa" people={people.byId} /> por pessoa
        </>
      }
      spoken={`${lead} ${formatBRL(perPersonCents)} por pessoa.`}
    />
  );
}
