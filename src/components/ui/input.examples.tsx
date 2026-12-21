import type { ExampleSet } from "@/components/design/example";
import { Input } from "@/components/ui/input";

export const inputExamples: ExampleSet = {
  slug: "input",
  name: "Input",
  group: "primitives",
  source: "src/components/ui/input.tsx",
  useWhen:
    "Single-line text such as a name, a room code or a search term. Use CurrencyInput for money and SelectField for a fixed list of choices.",
  examples: [
    {
      id: "default",
      title: "Empty and filled",
      render: () => (
        <div className="flex flex-col gap-3">
          <Input placeholder="Seu nome" />
          <Input defaultValue="Ana Souza" />
        </div>
      ),
    },
    {
      id: "invalid",
      title: "Invalid value",
      render: () => (
        <div className="flex flex-col gap-3">
          <Input aria-invalid defaultValue="ana souza" />
        </div>
      ),
    },
    {
      id: "disabled",
      title: "Disabled field",
      render: () => (
        <div className="flex flex-col gap-3">
          <Input disabled defaultValue="Ana Souza" />
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long text value",
      render: () => (
        <div className="flex flex-col gap-3">
          <Input defaultValue="Jantar de aniversário da Júlia no restaurante Fogo de Chão, unidade Vila Madalena" />
        </div>
      ),
    },
  ],
};
