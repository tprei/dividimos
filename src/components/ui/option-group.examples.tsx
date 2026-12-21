"use client";

import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Option, OptionGroup } from "@/components/ui/option-group";
import { cn } from "@/lib/utils";

const FILTERS = [
  { key: "todas", label: "Todas" },
  { key: "devo", label: "Devo" },
  { key: "recebo", label: "Recebo" },
] as const;

type Filter = (typeof FILTERS)[number]["key"];

function Tabs({ initial, disabled = false }: { initial: Filter; disabled?: boolean }) {
  const [value, setValue] = useState<Filter>(initial);
  return (
    <OptionGroup
      value={value}
      onValueChange={setValue}
      disabled={disabled}
      label="Filtrar conversas por saldo"
      className="flex border-b border-border"
    >
      {FILTERS.map(({ key, label }) => (
        <Option
          key={key}
          value={key}
          className={cn(
            "relative flex min-h-11 min-w-0 flex-1 items-center justify-center px-1 text-sm font-semibold outline-none focus-visible:bg-muted",
            key === value ? "text-foreground" : "text-muted-foreground",
            disabled && "opacity-50",
          )}
        >
          {label}
          {key === value && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />}
        </Option>
      ))}
    </OptionGroup>
  );
}

export const optionGroupExamples: ExampleSet = {
  slug: "option-group",
  name: "OptionGroup",
  group: "primitives",
  source: "src/components/ui/option-group.tsx",
  useWhen:
    "Use it to build a one-of choice whose options need their own look, such as filter tabs, and not for a standard switcher, which gets SegmentedControl.",
  examples: [
    {
      id: "filter-tabs",
      title: "Filter tabs",
      render: () => <Tabs initial="todas" />,
    },
    {
      id: "disabled",
      title: "Disabled",
      render: () => <Tabs initial="devo" disabled />,
    },
  ],
};
