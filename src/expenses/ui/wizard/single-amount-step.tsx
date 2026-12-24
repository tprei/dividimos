"use client";

import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { SplitEditor, type SplitPerson } from "@/expenses/ui/division/split-editor";
import { AmountField } from "@/expenses/ui/wizard/amount-field";
import type { ConsumptionSplit } from "@/expenses/ui/wizard/use-consumption-split";

type SingleAmountStepProps = {
  totalCents: number;
  onChangeCents: (cents: number) => void;
  onValidityChange: (valid: boolean) => void;
  autoFocus: boolean;
  people: SplitPerson[];
  consumption: ConsumptionSplit;
};

export function SingleAmountStep({
  totalCents,
  onChangeCents,
  onValidityChange,
  autoFocus,
  people,
  consumption,
}: SingleAmountStepProps) {
  const { draft } = consumption;
  return (
    <div className="space-y-4 px-4 py-3">
      <div className="space-y-2 split-typing:hidden">
        <AmountField
          valueCents={totalCents}
          onChangeCents={onChangeCents}
          onValidityChange={onValidityChange}
          autoFocus={autoFocus && totalCents === 0}
        />
        <AmountQuickAdd
          valueCents={totalCents}
          onChangeCents={onChangeCents}
        />
      </div>
      <section aria-labelledby="single-consumption" className="space-y-1.5">
        <h2 id="single-consumption" className="px-1 text-xs font-semibold text-muted-foreground">
          Quem consumiu
        </h2>
        <SplitEditor
          label="Quem consumiu"
          people={people}
          mode={draft.mode}
          onModeChange={consumption.setMode}
          included={draft.included}
          onToggle={consumption.toggle}
          basisPointsById={draft.percent.shares}
          centsById={consumption.centsById}
          onShareChange={consumption.setShare}
          completable={consumption.completable}
          onComplete={consumption.complete}
          onSplitEvenly={consumption.canSplitEvenly ? consumption.splitEvenly : null}
          emptyText="Escolha quem consumiu."
          shareVerb="consumiu"
          remainderCents={consumption.remainderCents}
        />
      </section>
    </div>
  );
}
