import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { SectionHeading } from "@/components/shared/section-heading";

export const sectionHeadingExamples: ExampleSet = {
  slug: "section-heading",
  name: "SectionHeading",
  group: "shared",
  source: "src/components/shared/section-heading.tsx",
  useWhen:
    "Heading for a block inside a screen, with an optional count and a trailing amount or link; not for a screen's own title, which belongs to ScreenHeader.",
  examples: [
    {
      id: "title-only",
      title: "Title only",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading title="Quem paga quem" />
        </div>
      ),
    },
    {
      id: "with-count",
      title: "With count",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionHeading title="Convites" count={2} />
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
