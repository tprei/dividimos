import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { SegmentedControl } from "@/shared/ui/segmented-control";

function TwoOptions() {
  const [value, setValue] = useState("unidade");
  return (
    <SegmentedControl
      aria-label="Como dividir"
      value={value}
      onChange={setValue}
      options={[
        { value: "unidade", label: "Por unidade" },
        { value: "compartilhado", label: "Compartilhado" },
      ]}
    />
  );
}

function ThreeOptions() {
  const [value, setValue] = useState("saldos");
  return (
    <SegmentedControl
      aria-label="Seções do grupo"
      value={value}
      onChange={setValue}
      options={[
        { value: "saldos", label: "Saldos" },
        { value: "contas", label: "Contas" },
        { value: "membros", label: "Membros" },
      ]}
    />
  );
}

export const segmentedControlExamples: ExampleSet = {
  slug: "segmented-control",
  name: "SegmentedControl",
  group: "primitives",
  source: "src/shared/ui/segmented-control.tsx",
  useWhen:
    "Use it for two to four exclusive options that apply as soon as one is picked, including any choice between two, where a select would only hide the other option, and reach for SwipeTabs when each option shows different content.",
  examples: [
    {
      id: "two-options",
      title: "Two options",
      render: () => <TwoOptions />,
    },
    {
      id: "three-options",
      title: "Three options",
      render: () => <ThreeOptions />,
    },
  ],
};
