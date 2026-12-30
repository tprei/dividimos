import { AutosaveField } from "@/shared/ui/autosave-field";
import type { ExampleSet } from "@/shared/ui/example";
import { Input } from "@/shared/ui/input";

const noop = () => undefined;

export const autosaveFieldExamples: ExampleSet = {
  slug: "autosave-field",
  name: "AutosaveField",
  group: "shared",
  source: "src/shared/ui/autosave-field.tsx",
  useWhen: "Use it around a field of something that already exists, which saves by itself when the person leaves it.",
  examples: [
    {
      id: "states",
      title: "Saving and saved",
      render: () => (
        <div className="grid w-full max-w-sm gap-4">
          <AutosaveField label="Nome" htmlFor="autosave-saving" state={{ status: "saving" }} onRetry={noop}>
            <Input id="autosave-saving" defaultValue="Lara Souza" />
          </AutosaveField>
          <AutosaveField label="Nome" htmlFor="autosave-saved" state={{ status: "saved" }} onRetry={noop}>
            <Input id="autosave-saved" defaultValue="Lara Souza" />
          </AutosaveField>
        </div>
      ),
    },
    {
      id: "problems",
      title: "Invalid, refused and hinted",
      render: () => (
        <div className="grid w-full max-w-sm gap-4">
          <AutosaveField
            label="Handle"
            htmlFor="autosave-invalid"
            state={{ status: "idle" }}
            problem="Esse @ já está em uso."
            onRetry={noop}
          >
            <Input id="autosave-invalid" defaultValue="lara" aria-invalid />
          </AutosaveField>
          <AutosaveField
            label="Nome"
            htmlFor="autosave-failed"
            state={{ status: "failed", message: "Sem conexão. Confira a internet e tente de novo." }}
            onRetry={noop}
          >
            <Input id="autosave-failed" defaultValue="Lara Souza" />
          </AutosaveField>
          <AutosaveField
            label="Handle"
            htmlFor="autosave-hint"
            state={{ status: "idle" }}
            hint="@larasouza está livre"
            onRetry={noop}
          >
            <Input id="autosave-hint" defaultValue="larasouza" />
          </AutosaveField>
        </div>
      ),
    },
  ],
};
