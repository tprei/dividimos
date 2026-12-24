import type { SplitDraftSeed } from "@/expenses/ui/division/use-split-draft";
import type { DraftSplit } from "@/expenses/domain/expense-draft";

/** Reopens the consumption split the store holds, or everyone equally. */
export function consumptionSeed(billSplits: DraftSplit[], peopleIds: readonly string[]): SplitDraftSeed {
  const splitType = billSplits[0]?.splitType;
  if (!splitType) return { mode: "equal", included: peopleIds };
  const included = billSplits.map((split) => split.userId);
  const centsById: Record<string, number> = {};
  for (const split of billSplits) centsById[split.userId] = split.computedAmountCents;
  if (splitType === "percentage") {
    const basisPointsById: Record<string, number> = {};
    for (const split of billSplits) basisPointsById[split.userId] = Math.round(split.value * 100);
    return { mode: "percentage", included, basisPointsById, keptCentsById: centsById };
  }
  if (splitType === "fixed") return { mode: "fixed", included, centsById, keptCentsById: centsById };
  return { mode: "equal", included, keptCentsById: centsById };
}
