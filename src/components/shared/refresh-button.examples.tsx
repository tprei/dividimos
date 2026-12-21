import { useEffect, useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { RefreshButton } from "@/components/shared/refresh-button";

function TapToRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (!refreshing) return;
    const timer = window.setTimeout(() => setRefreshing(false), 1500);
    return () => window.clearTimeout(timer);
  }, [refreshing]);
  return <RefreshButton refreshing={refreshing} onRefresh={() => setRefreshing(true)} />;
}

export const refreshButtonExamples: ExampleSet = {
  slug: "refresh-button",
  name: "RefreshButton",
  group: "shared",
  source: "src/components/shared/refresh-button.tsx",
  useWhen:
    "Header icon button that starts the shell's one refresh and spins while it runs; use it only on top-level routes, never on detail screens or wizards.",
  examples: [
    {
      id: "tap-to-refresh",
      title: "Tap to refresh",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <TapToRefresh />
        </div>
      ),
    },
    {
      id: "while-refreshing",
      title: "While refreshing",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <RefreshButton refreshing onRefresh={() => undefined} />
        </div>
      ),
    },
  ],
};
