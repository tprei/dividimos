"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { QuantityStepper } from "@/expenses/ui/quantity-stepper";

function Stepper({ initial, itemName }: { initial: number; itemName: string | null }) {
  const [quantity, setQuantity] = useState(initial);
  return (
    <div className="flex">
      <QuantityStepper quantity={quantity} onChange={setQuantity} itemName={itemName} />
    </div>
  );
}

export const quantityStepperExamples: ExampleSet = {
  slug: "quantity-stepper",
  name: "QuantityStepper",
  group: "shared",
  source: "src/expenses/ui/quantity-stepper.tsx",
  useWhen: "Use it wherever somebody changes how many units of an item were ordered.",
  examples: [
    {
      id: "one-unit",
      title: "One unit, which cannot go lower",
      render: () => <Stepper initial={1000} itemName={null} />,
    },
    {
      id: "weight",
      title: "Sold by weight, in whole steps",
      render: () => <Stepper initial={12_356} itemName="Queijo canastra" />,
    },
  ],
};
