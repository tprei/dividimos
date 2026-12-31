"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { AmountChoice, type AmountChoiceProps } from "@/shared/ui/amount-choice";

function Demo({
  start,
  ...props
}: Omit<AmountChoiceProps, "valueCents" | "onChange" | "label" | "leftLabel"> & { start?: number }) {
  const [cents, setCents] = useState(start ?? props.wholeCents ?? props.maxCents);
  return (
    <AmountChoice
      {...props}
      valueCents={cents}
      onChange={setCents}
      label="Valor do pagamento"
      leftLabel={props.tone === "negative" ? "Depois disso, faltam" : "Depois disso, Bia ainda deve"}
    />
  );
}

export const amountChoiceExamples: ExampleSet = {
  slug: "amount-choice",
  name: "AmountChoice",
  group: "shared",
  source: "src/shared/ui/amount-choice.tsx",
  useWhen:
    "Use it to pay, charge or register part of an amount the app already knows, and use CurrencyInput when the person is the one who knows the amount.",
  examples: [
    { id: "pay", title: "Paying everything", render: () => <Demo maxCents={17238} tone="negative" /> },
    { id: "part", title: "Receiving part of it", render: () => <Demo maxCents={23016} start={5000} tone="positive" /> },
    {
      id: "past",
      title: "Another amount that goes past everything",
      render: () => <Demo maxCents={23016} wholeCents={12000} tone="positive" />,
    },
    {
      id: "typed",
      title: "Nothing owed to this person, so the amount is typed",
      render: () => <Demo maxCents={5000} wholeCents={0} tone="negative" />,
    },
    { id: "tiny", title: "Too small to halve", render: () => <Demo maxCents={150} tone="negative" /> },
    { id: "large", title: "Amounts that need more room", render: () => <Demo maxCents={12345678} tone="negative" /> },
    {
      id: "disabled",
      title: "While the payment is being registered",
      render: () => <Demo maxCents={17238} tone="negative" disabled />,
    },
  ],
};
