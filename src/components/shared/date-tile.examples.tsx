import type { ExampleSet } from "@/components/design/example";
import { DateTile } from "@/components/shared/date-tile";
import { Money } from "@/components/shared/money";
import { ListRow } from "@/components/ui/list-row";
import { SectionCard } from "@/components/ui/section-card";

export const dateTileExamples: ExampleSet = {
  slug: "date-tile",
  name: "DateTile",
  group: "shared",
  source: "src/components/shared/date-tile.tsx",
  useWhen:
    "Use it at the start of a bill row so people find a bill by its day, and use plain text for a date that stands alone on a detail screen.",
  examples: [
    {
      id: "days",
      title: "Short and long days",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <DateTile date="2026-12-02" />
          <DateTile date="2026-12-23" />
          <DateTile date="2025-05-31" />
        </div>
      ),
    },
    {
      id: "bill-rows",
      title: "At the start of bill rows",
      render: () => (
        <SectionCard>
          <ListRow
            leading={<DateTile date="2026-12-20" />}
            title="Churrasco de fim de ano"
            subtitle="Família Oliveira"
            amount={<Money cents={48210} size="sm" />}
            note="você não entrou"
          />
          <ListRow
            leading={<DateTile date="2026-12-02" />}
            title="Mercado"
            subtitle="República"
            amount={<Money cents={9640} size="sm" />}
            note="você não entrou"
          />
        </SectionCard>
      ),
    },
  ],
};
