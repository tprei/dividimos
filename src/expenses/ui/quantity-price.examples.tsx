import type { ExampleSet } from "@/shared/ui/example";
import { QuantityPrice } from "@/expenses/ui/quantity-price";

export const quantityPriceExamples: ExampleSet = {
  slug: "quantity-price",
  name: "QuantityPrice",
  group: "shared",
  source: "src/expenses/ui/quantity-price.tsx",
  useWhen: "Use it under an item name to show how many units came and what each one costs.",
  examples: [
    {
      id: "units",
      title: "Several units",
      render: () => <QuantityPrice quantity={4000} unitPriceCents={1200} className="text-sm" />,
    },
    {
      id: "weight",
      title: "Sold by weight, with a big price",
      render: () => <QuantityPrice quantity={356} unitPriceCents={1_234_567} className="text-sm" />,
    },
  ],
};
