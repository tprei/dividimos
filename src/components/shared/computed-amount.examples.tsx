import type { ExampleSet } from "@/components/design/example";
import { ComputedAmount, type ComputedAmountPerson } from "@/components/shared/computed-amount";

const people = new Map<string, ComputedAmountPerson>([
  ["ana", { displayName: "Ana", avatarUrl: null, isViewer: true }],
  ["bruno", { displayName: "Bruno", avatarUrl: null }],
  ["carla", { displayName: "Carla", avatarUrl: null }],
]);

export const computedAmountExamples: ExampleSet = {
  slug: "computed-amount",
  name: "ComputedAmount",
  group: "shared",
  source: "src/components/shared/computed-amount.tsx",
  useWhen: "Use it for an amount the app works out from a split, so a tap shows the calculation behind it.",
  examples: [
    {
      id: "shared-item",
      title: "Shared item",
      render: () => (
        <ComputedAmount
          cents={3000}
          label="Sua parte da pizza"
          people={people}
          explanation={{
            operands: [
              { op: "start", label: "Pizza", cents: 9000 },
              { op: "divide", label: "3 pessoas", people: ["ana", "bruno", "carla"] },
            ],
            resultCents: 3000,
          }}
        />
      ),
    },
    {
      id: "running-share",
      title: "Running share with fee",
      render: () => (
        <ComputedAmount
          cents={4620}
          size="lg"
          label="Sua parte"
          explanation={{
            operands: [
              { op: "start", label: "Seus itens", cents: 4200 },
              { op: "add", label: "Serviço", cents: 420 },
            ],
            resultCents: 4620,
          }}
        />
      ),
    },
  ],
};
