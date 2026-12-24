import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { Switch } from "@/shared/ui/switch";

function StatefulToggle() {
  const [enabled, setEnabled] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm font-medium">Notificações push</p>
      <Switch aria-label="Notificações push" checked={enabled} onCheckedChange={setEnabled} />
    </div>
  );
}

export const switchExamples: ExampleSet = {
  slug: "switch",
  name: "Switch",
  group: "primitives",
  source: "src/shared/ui/switch.tsx",
  useWhen:
    "Use it for a setting that takes effect the moment it is flipped, labelled with what it turns on, and use a checkbox for choices that are only saved with a form.",
  examples: [
    {
      id: "toggle",
      title: "Stateful toggle",
      render: () => <StatefulToggle />,
    },
    {
      id: "sizes",
      title: "Default and small",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Switch aria-label="Tamanho padrão" defaultChecked />
          <Switch aria-label="Tamanho pequeno" size="sm" defaultChecked />
          <Switch aria-label="Tamanho padrão" />
          <Switch aria-label="Tamanho pequeno" size="sm" />
        </div>
      ),
    },
    {
      id: "states",
      title: "Disabled and invalid",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Switch aria-label="Dividir igualmente" disabled />
          <Switch aria-label="Dividir igualmente" disabled defaultChecked />
          <Switch aria-label="Aceitar os termos" aria-invalid />
        </div>
      ),
    },
  ],
};
