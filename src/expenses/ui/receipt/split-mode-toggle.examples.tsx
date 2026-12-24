"use client";

import { useState } from "react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ExampleSet } from "@/shared/ui/example";
import { SplitModeToggle } from "@/expenses/ui/receipt/split-mode-toggle";

function Toggle({ initial, pending = false, missing = false }: {
  initial: ClaimMode | null;
  pending?: boolean;
  missing?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <SplitModeToggle itemName="Chopp" value={value} pending={pending} missing={missing} onChange={setValue} />
  );
}

export const splitModeToggleExamples: ExampleSet = {
  slug: "split-mode-toggle",
  name: "SplitModeToggle",
  group: "shared",
  source: "src/expenses/ui/receipt/split-mode-toggle.tsx",
  useWhen: "Use it on a receipt line with several units, below a legend that names the two icons.",
  examples: [
    { id: "per-unit", title: "Per unit", render: () => <Toggle initial="per_unit" /> },
    { id: "shared", title: "Shared", render: () => <Toggle initial="shared" /> },
    { id: "waiting", title: "Waiting for a suggestion", render: () => <Toggle initial={null} pending /> },
    { id: "missing", title: "Not chosen after trying to go on", render: () => <Toggle initial={null} missing /> },
  ],
};
