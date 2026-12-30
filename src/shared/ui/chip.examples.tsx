import type { ExampleSet } from "@/shared/ui/example";
import { Chip } from "@/shared/ui/chip";

export const chipExamples: ExampleSet = {
  slug: "chip",
  name: "Chip",
  group: "primitives",
  source: "src/shared/ui/chip.tsx",
  useWhen:
    "Use it as a short read-only label for a status or a category, and reach for ChoiceChip when the label has to be tappable.",
  examples: [
    {
      id: "tones",
      title: "Tones",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Chip tone="neutral">Na conta</Chip>
          <Chip tone="primary">Você</Chip>
          <Chip tone="success">Pago</Chip>
          <Chip tone="danger">Atrasado</Chip>
          <Chip tone="warning">Pendente</Chip>
          <Chip tone="guest">Convidado</Chip>
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Chip size="sm">Pendente</Chip>
          <Chip size="md">Pendente</Chip>
        </div>
      ),
    },
  ],
};
