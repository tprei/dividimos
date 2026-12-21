import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { SelectionMark } from "@/components/ui/selection-mark";

const ROW_CLASSES =
  "flex min-h-11 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left";

const PEOPLE = ["Ana Souza", "Bruno Lima", "Carla Mendes"] as const;

function Row({ name, selected }: { name: string; selected: boolean }) {
  return (
    <div className={ROW_CLASSES}>
      <span className="min-w-0 flex-1 text-sm font-semibold">{name}</span>
      <SelectionMark selected={selected} />
    </div>
  );
}

function PickList() {
  const [picked, setPicked] = useState<string[]>(["Ana Souza"]);
  return (
    <div className="flex flex-col gap-3">
      {PEOPLE.map((name) => {
        const selected = picked.includes(name);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={selected}
            onClick={() =>
              setPicked((current) =>
                current.includes(name)
                  ? current.filter((item) => item !== name)
                  : [...current, name],
              )
            }
            className={ROW_CLASSES}
          >
            <span className="min-w-0 flex-1 text-sm font-semibold">{name}</span>
            <SelectionMark selected={selected} />
          </button>
        );
      })}
    </div>
  );
}

export const selectionMarkExamples: ExampleSet = {
  slug: "selection-mark",
  name: "SelectionMark",
  group: "primitives",
  source: "src/components/ui/selection-mark.tsx",
  useWhen:
    "Use it as the round check at the end of a selectable row to show the row is picked, with the row itself staying the control that carries the pressed state.",
  examples: [
    {
      id: "states",
      title: "Selected and unselected",
      render: () => (
        <div className="flex flex-col gap-3">
          <Row name="Ana Souza" selected />
          <Row name="Bruno Lima" selected={false} />
        </div>
      ),
    },
    {
      id: "toggle",
      title: "Tap to select",
      render: () => <PickList />,
    },
    {
      id: "long-name",
      title: "Long name",
      render: () => (
        <div className="flex flex-col gap-3">
          <Row name="Maria Fernanda Albuquerque de Souza Campos" selected />
        </div>
      ),
    },
  ],
};
