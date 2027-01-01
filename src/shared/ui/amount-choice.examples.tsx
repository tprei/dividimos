"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { AmountChoice, type AmountChoiceProps } from "@/shared/ui/amount-choice";
import { Button } from "@/shared/ui/button";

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

function DebtArrives() {
  const [cents, setCents] = useState(0);
  const [valid, setValid] = useState(true);
  const [arrived, setArrived] = useState(false);
  return (
    <div className="space-y-3">
      <AmountChoice
        maxCents={arrived ? 7000 : 5000}
        wholeCents={arrived ? 2000 : 0}
        valueCents={cents}
        onChange={setCents}
        onValidityChange={setValid}
        tone="negative"
        label="Valor do pagamento"
        leftLabel="Depois disso, faltam"
      />
      <div className="flex flex-wrap gap-2">
        <Button disabled={!valid || cents === 0}>Registrar</Button>
        <Button variant="outline" onClick={() => setArrived((before) => !before)}>
          {arrived ? "Tirar a dívida de R$ 20,00" : "Chegar uma dívida de R$ 20,00"}
        </Button>
      </div>
    </div>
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
    {
      id: "debt-arrives",
      title: "A debt that arrives after R$ 60,00 was typed, which the limit of R$ 50,00 refused",
      render: () => <DebtArrives />,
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
