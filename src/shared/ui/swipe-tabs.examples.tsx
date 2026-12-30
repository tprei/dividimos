import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SwipeTabs } from "@/shared/ui/swipe-tabs";

const SECTIONS = [
  { value: "saldos", label: "Saldos" },
  { value: "contas", label: "Contas" },
  { value: "membros", label: "Membros" },
];

const ROWS: Record<string, string> = {
  saldos: "Você deve para a Marina",
  contas: "Mercado da semana",
  membros: "Marina Duarte",
};

function GroupSections({ note }: { note?: string }) {
  const [value, setValue] = useState("contas");
  return (
    <SwipeTabs
      aria-label="Seções do grupo"
      value={value}
      onChange={setValue}
      options={SECTIONS}
      footer={note && <p className="mt-4 text-sm text-muted-foreground">{note}</p>}
    >
      <SectionCard className="mt-4">
        <ListRow title={ROWS[value]} />
      </SectionCard>
    </SwipeTabs>
  );
}

export const swipeTabsExamples: ExampleSet = {
  slug: "swipe-tabs",
  name: "SwipeTabs",
  group: "shared",
  source: "src/shared/ui/swipe-tabs.tsx",
  useWhen:
    "Use it to switch between sections of a screen by tap or by swipe, and keep SegmentedControl for a choice inside a form, where a stray swipe would change the answer.",
  examples: [
    {
      id: "sections",
      title: "Sections of a screen",
      render: () => <GroupSections />,
    },
    {
      id: "with-footer",
      title: "Footer that stays put",
      render: () => <GroupSections note="Fica no lugar quando a seção muda." />,
    },
  ],
};
