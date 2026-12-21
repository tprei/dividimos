import type { ExampleSet } from "@/components/design/example";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const labelExamples: ExampleSet = {
  slug: "label",
  name: "Label",
  group: "primitives",
  source: "src/components/ui/label.tsx",
  useWhen:
    "The visible caption of one form control, linked to it with htmlFor. Do not use it as a heading or for text that labels no control.",
  examples: [
    {
      id: "with-input",
      title: "Label with input",
      render: () => (
        <div className="flex flex-col gap-3">
          <Label htmlFor="label-nome">Nome</Label>
          <Input id="label-nome" placeholder="Seu nome" />
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long label text",
      render: () => (
        <div className="flex flex-col gap-3">
          <Label htmlFor="label-pessoas">
            Quantas pessoas dividiram essa conta, incluindo você e quem pagou?
          </Label>
          <Input id="label-pessoas" defaultValue="4" />
        </div>
      ),
    },
  ],
};
