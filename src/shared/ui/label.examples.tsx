import type { ExampleSet } from "@/shared/ui/example";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

export const labelExamples: ExampleSet = {
  slug: "label",
  name: "Label",
  group: "primitives",
  source: "src/shared/ui/label.tsx",
  useWhen:
    "Use it as the visible caption of one form control, linked through htmlFor, and never as a heading or for text that labels nothing.",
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
