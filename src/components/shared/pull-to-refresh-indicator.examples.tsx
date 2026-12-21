import type { ExampleSet } from "@/components/design/example";
import { PullToRefreshIndicator } from "@/components/shared/pull-to-refresh-indicator";

export const pullToRefreshIndicatorExamples: ExampleSet = {
  slug: "pull-to-refresh-indicator",
  name: "PullToRefreshIndicator",
  group: "shared",
  source: "src/components/shared/pull-to-refresh-indicator.tsx",
  useWhen:
    "Pull feedback pill for top-level lists that turns into a spinner while refreshing; the shell owns it, so never place it on detail screens, wizards, or settings.",
  examples: [
    {
      id: "pulling",
      title: "Pulling, not armed",
      render: () => (
        <div className="relative h-24 rounded-lg border bg-muted">
          <PullToRefreshIndicator distance={40} threshold={80} contentOffset={0} refreshing={false} />
        </div>
      ),
    },
    {
      id: "armed",
      title: "Armed to release",
      render: () => (
        <div className="relative h-24 rounded-lg border bg-muted">
          <PullToRefreshIndicator distance={96} threshold={80} contentOffset={0} refreshing={false} />
        </div>
      ),
    },
    {
      id: "refreshing",
      title: "While refreshing",
      render: () => (
        <div className="relative h-24 rounded-lg border bg-muted">
          <PullToRefreshIndicator distance={0} threshold={80} contentOffset={52} refreshing />
        </div>
      ),
    },
  ],
};
