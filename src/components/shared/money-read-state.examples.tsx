import type { ExampleSet } from "@/components/design/example";
import { MoneyReadState } from "@/components/shared/money-read-state";

export const moneyReadStateExamples: ExampleSet = {
  slug: "money-read-state",
  name: "MoneyReadState",
  group: "shared",
  source: "src/components/shared/money-read-state.tsx",
  useWhen:
    "Use it in place of an amount that is still loading, failed to load or is waiting for a group member to grant access, and never for an amount that really is zero.",
  examples: [
    {
      id: "inline",
      title: "Inline states",
      render: () => (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Ana</span>
            <MoneyReadState status="loading" variant="inline" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Bruno</span>
            <MoneyReadState status="error" variant="inline" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Carla</span>
            <MoneyReadState status="error" variant="inline" onRetry={() => undefined} />
          </div>
        </div>
      ),
    },
    {
      id: "card-loading",
      title: "Card loading",
      render: () => <MoneyReadState status="loading" variant="card" />,
    },
    {
      id: "card-error",
      title: "Card error",
      render: () => <MoneyReadState status="error" variant="card" onRetry={() => undefined} />,
    },
    {
      id: "locked",
      title: "Locked group",
      render: () => (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Ana</span>
            <MoneyReadState status="locked" variant="inline" />
          </div>
          <MoneyReadState status="locked" variant="card" />
        </div>
      ),
    },
  ],
};
