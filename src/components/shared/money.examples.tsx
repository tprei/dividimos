import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";

export const moneyExamples: ExampleSet = {
  slug: "money",
  name: "Money",
  group: "shared",
  source: "src/components/shared/money.tsx",
  useWhen:
    "Use it for every amount in reais, passing integer cents and letting it format them, so no component calls formatBRL in JSX.",
  examples: [
    {
      id: "sizes",
      title: "Sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Money cents={12345} size="sm" />
          <Money cents={12345} size="md" />
          <Money cents={12345} size="lg" />
          <Money cents={12345} size="hero" />
        </div>
      ),
    },
    {
      id: "tones",
      title: "Tones",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Money cents={12345} tone="positive" />
          <Money cents={-12345} tone="negative" />
          <Money cents={0} tone="neutral" />
        </div>
      ),
    },
    {
      id: "sign",
      title: "Sign",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Money cents={-12345} />
          <Money cents={12345} />
          <Money cents={12345} signed />
          <Money cents={-12345} signed />
        </div>
      ),
    },
  ],
};
