import type { ExampleSet } from "@/shared/ui/example";
import {
  AmountPopover,
  ComputedAmount,
  computedAmountUnderline,
  type ComputedAmountPerson,
} from "@/expenses/ui/division/computed-amount";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

const people = new Map<string, ComputedAmountPerson>([
  ["ana", { displayName: "Ana", avatarUrl: null, isViewer: true }],
  ["bruno", { displayName: "Bruno", avatarUrl: null }],
  ["carla", { displayName: "Carla", avatarUrl: null }],
]);

export const computedAmountExamples: ExampleSet = {
  slug: "computed-amount",
  name: "ComputedAmount",
  group: "shared",
  source: "src/expenses/ui/division/computed-amount.tsx",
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
    {
      id: "with-discount",
      title: "Running share with a discount",
      render: () => (
        <ComputedAmount
          cents={3925}
          size="lg"
          label="Sua parte"
          explanation={{
            operands: [
              { op: "start", label: "Strogonoff de frango", cents: 4500 },
              { op: "add", label: "Taxas fixas", cents: 50 },
              { op: "subtract", label: "Desconto", cents: 625 },
            ],
            resultCents: 3925,
          }}
        />
      ),
    },
    {
      id: "with-action",
      title: "Own trigger with an action under the result",
      render: () => (
        <AmountPopover
          cents={4620}
          label="Parte de Bruno"
          explanation={{
            operands: [
              { op: "start", label: "Picanha por 3", cents: 4200 },
              { op: "add", label: "Taxa de serviço (10%)", cents: 420 },
            ],
            resultCents: 4620,
          }}
          trigger={
            <button
              type="button"
              aria-label="Bruno, R$ 46,20 ver cálculo"
              className="flex min-h-11 items-center gap-2 rounded-xl px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Bruno
              <span className={computedAmountUnderline}>
                <Money cents={4620} size="sm" className="font-bold" />
              </span>
            </button>
          }
        >
          <Button type="button" variant="destructive">
            Tirar da sala
          </Button>
        </AmountPopover>
      ),
    },
  ],
};
