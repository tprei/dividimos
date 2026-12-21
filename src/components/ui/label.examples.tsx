import type { ExampleSet } from "@/components/design/example";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const labelExamples: ExampleSet = {
  slug: "label",
  name: "Label",
  group: "primitives",
  source: "src/components/ui/label.tsx",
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
