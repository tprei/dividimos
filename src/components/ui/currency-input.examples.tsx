import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { CurrencyInput } from "@/components/ui/currency-input";
import { MAX_EXPENSE_CENTS } from "@/lib/expense-money";

function AmountExample({
  initialCents,
  disabled = false,
}: {
  initialCents: number;
  disabled?: boolean;
}) {
  const [cents, setCents] = useState(initialCents);
  return (
    <div className="flex flex-col gap-3">
      <CurrencyInput
        aria-label="Valor total"
        valueCents={cents}
        onChangeCents={setCents}
        disabled={disabled}
      />
    </div>
  );
}

export const currencyInputExamples: ExampleSet = {
  slug: "currency-input",
  name: "CurrencyInput",
  group: "primitives",
  source: "src/components/ui/currency-input.tsx",
  useWhen:
    "Use it only for amounts in reais, which people type as 42,50 and the app keeps as integer cents, while quantities, percentages and plain text go in Input.",
  examples: [
    {
      id: "empty",
      title: "Empty field",
      render: () => <AmountExample initialCents={0} />,
    },
    {
      id: "filled",
      title: "Filled amount",
      render: () => <AmountExample initialCents={4250} />,
    },
    {
      id: "disabled",
      title: "Disabled field",
      render: () => <AmountExample initialCents={8990} disabled />,
    },
    {
      id: "largest",
      title: "Largest amount",
      render: () => <AmountExample initialCents={MAX_EXPENSE_CENTS} />,
    },
  ],
};
