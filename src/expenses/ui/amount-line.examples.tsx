import type { ExampleSet } from "@/shared/ui/example";
import { AmountLine } from "@/expenses/ui/amount-line";

export const amountLineExamples: ExampleSet = {
  slug: "amount-line",
  name: "AmountLine",
  group: "shared",
  source: "src/expenses/ui/amount-line.tsx",
  useWhen: "Use it for a subtotal or a fee that sits between the items and the total of a bill.",
  examples: [
    {
      id: "fees",
      title: "Fees under a list of items",
      render: () => (
        <div className="space-y-2">
          <AmountLine label="Taxa de serviço (10%)" cents={1_234_567} />
          <AmountLine label="Taxas fixas" cents={1500} />
          <AmountLine label="Desconto" cents={-2500} />
        </div>
      ),
    },
  ],
};
