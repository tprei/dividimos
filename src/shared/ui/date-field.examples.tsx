import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { ChoiceChip } from "@/shared/ui/choice-chip";
import { DateField } from "@/shared/ui/date-field";
import { buildDateShortcuts, toIsoDate } from "@/shared/ui/date-shortcuts";

function isoDaysAgo(days: number): string {
  const now = new Date();
  return toIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}

function FieldDate({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">Data do recibo</p>
      <DateField label="Data do recibo" value={value} onChange={setValue} />
    </div>
  );
}

function ShortcutDate({ daysAgo }: { daysAgo: number }) {
  const [value, setValue] = useState(() => isoDaysAgo(daysAgo));
  const [shortcuts] = useState(() => buildDateShortcuts(isoDaysAgo(0)).slice(0, 3));
  return (
    <div className="flex flex-wrap items-center gap-3">
      {shortcuts.map((shortcut) => (
        <ChoiceChip
          key={shortcut.iso}
          selected={shortcut.iso === value}
          onClick={() => setValue(shortcut.iso)}
        >
          {shortcut.label}
        </ChoiceChip>
      ))}
      <DateField label="Escolher outra data" variant="chip" value={value} onChange={setValue} />
    </div>
  );
}

function InlineDate({ daysAgo }: { daysAgo: number }) {
  const [value, setValue] = useState(() => isoDaysAgo(daysAgo));
  return <DateField label="Data da conta" variant="inline" value={value} onChange={setValue} />;
}

export const dateFieldExamples: ExampleSet = {
  slug: "date-field",
  name: "DateField",
  group: "primitives",
  source: "src/shared/ui/date-field.tsx",
  useWhen:
    "Use it to pick a single day, as a full field in a form, as a chip next to quick shortcuts or inline when today is usually right, since it handles neither ranges nor times.",
  examples: [
    {
      id: "field",
      title: "Field variant",
      render: () => <FieldDate initial="2026-12-19" />,
    },
    {
      id: "field-empty",
      title: "Empty value",
      render: () => <FieldDate initial="" />,
    },
    {
      id: "chip-shortcuts",
      title: "Chip with shortcuts",
      render: () => <ShortcutDate daysAgo={1} />,
    },
    {
      id: "chip-day",
      title: "Chip with day",
      render: () => <ShortcutDate daysAgo={15} />,
    },
    {
      id: "inline-today",
      title: "Inline, already right",
      render: () => <InlineDate daysAgo={0} />,
    },
    {
      id: "inline-day",
      title: "Inline with another day",
      render: () => <InlineDate daysAgo={40} />,
    },
  ],
};
