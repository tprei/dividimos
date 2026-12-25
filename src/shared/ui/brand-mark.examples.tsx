"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { BrandMark } from "@/shared/ui/brand-mark";
import type { BrandMarkState } from "@/shared/ui/brand-mark-motion";
import { Button } from "@/shared/ui/button";

const STATES: readonly { state: BrandMarkState; label: string }[] = [
  { state: "logo", label: "Logo" },
  { state: "blinking", label: "Piscando" },
  { state: "seed", label: "Ponto" },
  { state: "dots", label: "Pensando" },
  { state: "working", label: "Trabalhando" },
  { state: "looking", label: "Procurando" },
  { state: "done", label: "Pronto" },
  { state: "even", label: "Quites" },
  { state: "offline", label: "Sem conexão" },
];

function EveryChange() {
  const [state, setState] = useState<BrandMarkState>("logo");
  return (
    <div className="flex flex-col items-start gap-4">
      <BrandMark state={state} className="size-24" />
      <div className="flex flex-wrap gap-2">
        {STATES.map((option) => (
          <Button
            key={option.state}
            type="button"
            variant={option.state === state ? "default" : "secondary"}
            aria-pressed={option.state === state}
            onClick={() => setState(option.state)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

export const brandMarkExamples: ExampleSet = {
  slug: "brand-mark",
  name: "BrandMark",
  group: "shared",
  source: "src/shared/ui/brand-mark.tsx",
  useWhen:
    "Use it for a wait that has no shape of its own, such as a button at work, a gesture or a lost connection, and use Skeleton whenever the content that is coming can be drawn.",
  examples: [
    {
      id: "states",
      title: "Every state",
      render: () => (
        <div className="grid grid-cols-4 gap-4">
          {STATES.map(({ state, label }) => (
            <div key={state} className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
              <BrandMark state={state} className="size-12" />
              {label}
            </div>
          ))}
        </div>
      ),
    },
    {
      id: "changes",
      title: "Any state into any other",
      render: () => <EveryChange />,
    },
    {
      id: "sizes",
      title: "From button icon to dialog",
      render: () => (
        <div className="flex flex-wrap items-center gap-4">
          <BrandMark state="working" className="size-4" />
          <BrandMark state="working" />
          <BrandMark state="working" className="size-6" />
          <BrandMark state="working" className="size-10" />
        </div>
      ),
    },
  ],
};
