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
    "Money in reais, typed as pt-BR text such as 42,50 and held as integer cents. Use it only for amounts, never for quantities, percentages or plain text.",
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
