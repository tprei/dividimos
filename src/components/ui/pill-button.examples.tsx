import { Undo2 } from "lucide-react";
import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { PillButton } from "@/components/ui/pill-button";

const QUICK_ADD_CENTS = [1000, 2000, 5000];

function QuickAddExample() {
  const [steps, setSteps] = useState<number[]>([]);
  const totalCents = steps.reduce((sum, cents) => sum + cents, 0);
  return (
    <div className="flex flex-col gap-3">
      <Money cents={totalCents} size="lg" />
      <div className="flex flex-wrap items-center gap-3">
        {QUICK_ADD_CENTS.map((cents) => (
          <PillButton
            key={cents}
            tone="outline"
            aria-label={`Adicionar R$${cents / 100}`}
            onClick={() => setSteps((current) => [...current, cents])}
          >
            +R${cents / 100}
          </PillButton>
        ))}
        <PillButton
          tone="ghost"
          disabled={steps.length === 0}
          onClick={() => setSteps((current) => current.slice(0, -1))}
        >
          <Undo2 />
          Desfazer
        </PillButton>
      </div>
    </div>
  );
}

export const pillButtonExamples: ExampleSet = {
  slug: "pill-button",
  name: "Pill button",
  group: "primitives",
  source: "src/components/ui/pill-button.tsx",
  useWhen:
    "Use PillButton for a one-tap pill such as a quick amount or an inline invite, not for form submission or navigation (use Button for those).",
  examples: [
    {
      id: "tones",
      title: "Four tones",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <PillButton tone="muted" aria-label="Adicionar R$10">
            +R$10
          </PillButton>
          <PillButton tone="outline" aria-label="Adicionar R$20">
            +R$20
          </PillButton>
          <PillButton tone="primary" aria-label="Adicionar R$50">
            +R$50
          </PillButton>
          <PillButton tone="ghost">
            <Undo2 />
            Desfazer
          </PillButton>
        </div>
      ),
    },
    {
      id: "quick-add",
      title: "Quick add total",
      render: () => <QuickAddExample />,
    },
    {
      id: "disabled",
      title: "Disabled pills",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <PillButton tone="outline" aria-label="Convidar Marina" disabled>
            Convidar
          </PillButton>
          <PillButton tone="primary" disabled>
            Salvar
          </PillButton>
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long label",
      render: () => (
        <div className="flex flex-col gap-3">
          <PillButton tone="outline">
            <span className="truncate">Convidar Maria Fernanda Oliveira dos Santos Batista</span>
          </PillButton>
        </div>
      ),
    },
  ],
};
