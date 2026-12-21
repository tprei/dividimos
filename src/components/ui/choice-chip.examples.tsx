import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { ChoiceChip } from "@/components/ui/choice-chip";

const SPLIT_OPTIONS = ["Igual para todos", "Por item", "Por pessoa"] as const;

function SplitChips() {
  const [value, setValue] = useState<string>("Por item");
  return (
    <div className="flex flex-wrap items-center gap-3">
      {SPLIT_OPTIONS.map((option) => (
        <ChoiceChip key={option} selected={option === value} onClick={() => setValue(option)}>
          {option}
        </ChoiceChip>
      ))}
    </div>
  );
}

export const choiceChipExamples: ExampleSet = {
  slug: "choice-chip",
  name: "ChoiceChip",
  group: "primitives",
  source: "src/components/ui/choice-chip.tsx",
  useWhen:
    "Use it for quick one-tap answers that apply right away and may wrap onto several lines, while long lists and values saved later with a form belong in a field.",
  examples: [
    {
      id: "group",
      title: "Group of three",
      render: () => <SplitChips />,
    },
    {
      id: "sizes",
      title: "Small and medium",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <ChoiceChip selected size="sm">
            Por item
          </ChoiceChip>
          <ChoiceChip selected={false} size="sm">
            Por pessoa
          </ChoiceChip>
          <ChoiceChip selected size="md">
            Por item
          </ChoiceChip>
          <ChoiceChip selected={false} size="md">
            Por pessoa
          </ChoiceChip>
        </div>
      ),
    },
    {
      id: "disabled",
      title: "Disabled states",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <ChoiceChip selected disabled>
            Por item
          </ChoiceChip>
          <ChoiceChip selected={false} disabled>
            Por pessoa
          </ChoiceChip>
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long text",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <ChoiceChip selected>Dividir só com quem pediu a sobremesa</ChoiceChip>
          <ChoiceChip selected={false}>Dividir igual com todo o grupo da mesa</ChoiceChip>
        </div>
      ),
    },
  ],
};
