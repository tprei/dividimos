import type { ExampleSet } from "@/shared/ui/example";
import { Money } from "@/shared/ui/money";
import { SectionHeading } from "@/shared/ui/section-heading";

export const sectionHeadingExamples: ExampleSet = {
  slug: "section-heading",
  name: "SectionHeading",
  group: "shared",
  source: "src/shared/ui/section-heading.tsx",
  useWhen:
    "Use it to head a block inside a screen, with an optional count and a trailing amount or link, while the screen's own title belongs to ScreenHeader.",
  examples: [
    {
      id: "title-only",
      title: "Title only",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading title="Entre os outros" />
        </div>
      ),
    },
    {
      id: "with-count",
      title: "With count",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading title="Pra acertar" count={4} />
        </div>
      ),
    },
    {
      id: "with-amounts",
      title: "With amounts",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading title="A pagar" trailing={<Money cents={18450} tone="negative" />} />
          <SectionHeading title="A receber" trailing={<Money cents={9600} tone="positive" />} />
        </div>
      ),
    },
    {
      id: "long-title",
      title: "Long Portuguese title",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading
            title="Divisão das despesas da viagem para a praia de Ubatuba no fim do ano"
            count={12}
          />
        </div>
      ),
    },
  ],
};
