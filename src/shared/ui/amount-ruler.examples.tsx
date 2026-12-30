"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { AmountRuler } from "@/shared/ui/amount-ruler";
import { Money } from "@/shared/ui/money";

function Demo({ maxCents, start }: { maxCents: number; start: number }) {
  const [cents, setCents] = useState(start);
  return (
    <div className="space-y-2">
      <p className="text-center">
        <Money cents={cents} size="lg" />
      </p>
      <AmountRuler maxCents={maxCents} valueCents={cents} onChange={setCents} label="Valor" />
    </div>
  );
}

export const amountRulerExamples: ExampleSet = {
  slug: "amount-ruler",
  name: "AmountRuler",
  group: "shared",
  source: "src/shared/ui/amount-ruler.tsx",
  useWhen:
    "Use it inside AmountChoice to slide to part of a known amount, and use CurrencyInput alone when no amount is known yet.",
  examples: [
    { id: "half", title: "Resting on the half", render: () => <Demo maxCents={17238} start={8619} /> },
    { id: "between", title: "An exact amount between two ticks", render: () => <Demo maxCents={17238} start={3712} /> },
    {
      id: "small",
      title: "A small debt, one tick every ten cents",
      render: () => <Demo maxCents={1290} start={400} />,
    },
    { id: "large", title: "A large debt", render: () => <Demo maxCents={1234567} start={1234567} /> },
  ],
};
