import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { SelectField, type SelectOption } from "@/components/ui/select-field";

const groupOptions: SelectOption[] = [
  { value: "casa", label: "Casa" },
  { value: "viagem", label: "Viagem" },
  { value: "trabalho", label: "Trabalho" },
];

const longGroupOptions: SelectOption[] = [
  {
    value: "republica",
    label: "República da Rua Harmonia, 120, bloco B, apartamento 304",
  },
  { value: "casa", label: "Casa" },
];

function GroupField({
  initialValue,
  options,
  placeholder,
  disabled = false,
}: {
  initialValue: string;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <div className="flex flex-col gap-3">
      <SelectField
        label="Grupo"
        value={value}
        options={options}
        onChange={setValue}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}

export const selectFieldExamples: ExampleSet = {
  slug: "select-field",
  name: "SelectField",
  group: "primitives",
  source: "src/components/ui/select-field.tsx",
  useWhen:
    "One choice from a list of several options, in a labeled field. Avoid it for two choices, where SegmentedControl fits better, and for free text.",
  examples: [
    {
      id: "default",
      title: "Selected option",
      render: () => <GroupField initialValue="casa" options={groupOptions} />,
    },
    {
      id: "empty",
      title: "Empty with placeholder",
      render: () => (
        <GroupField
          initialValue=""
          options={groupOptions}
          placeholder="Escolha um grupo"
        />
      ),
    },
    {
      id: "disabled",
      title: "Disabled field",
      render: () => (
        <GroupField initialValue="viagem" options={groupOptions} disabled />
      ),
    },
    {
      id: "long-text",
      title: "Long option label",
      render: () => (
        <GroupField initialValue="republica" options={longGroupOptions} />
      ),
    },
  ],
};
