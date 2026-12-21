import type { ExampleSet } from "@/components/design/example";
import { PersonLabel } from "@/components/shared/person-label";

export const personLabelExamples: ExampleSet = {
  slug: "person-label",
  name: "PersonLabel",
  group: "shared",
  source: "src/components/shared/person-label.tsx",
  useWhen:
    "Use PersonLabel beside a UserAvatar or GuestAvatar to show a person's name with their @handle or a short note; do not use it for group names.",
  examples: [
    {
      id: "handle",
      title: "Name and handle",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <PersonLabel name="Luiza Andrade" handle="luiza" />
          <PersonLabel name="Bruno Costa" />
        </div>
      ),
    },
    {
      id: "secondary",
      title: "Secondary note",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <PersonLabel name="Bruno Costa" secondary="como convidado" />
        </div>
      ),
    },
    {
      id: "override",
      title: "Name override",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <PersonLabel name="Bruno Costa" overrideName="Tio Bruno" handle="bruno" />
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long name truncates",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-48">
            <PersonLabel name="Maria Fernanda da Silva Vasconcelos" handle="mariafernanda" />
          </div>
        </div>
      ),
    },
  ],
};
