"use client";

import { useEffect } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useSplitDraft } from "@/expenses/ui/division/use-split-draft";
import { consumptionSeed } from "@/expenses/ui/wizard/division-state";

/**
 * Who consumed, for a bill with one amount. Every change is written to the draft.
 * While there is no total, typed amounts stay as they were given for the last one.
 * A bill by items is divided item by item, so there it stays quiet.
 */
export function useConsumptionSplit(peopleIds: string[], totalCents: number, active: boolean) {
  const splitBillEqually = useDraftStore((state) => state.splitBillEqually);
  const splitBillByBasisPoints = useDraftStore((state) => state.splitBillByBasisPoints);
  const splitBillByFixed = useDraftStore((state) => state.splitBillByFixed);
  const consumption = useSplitDraft({
    peopleIds,
    totalCents,
    includeNewcomers: true,
    seed: () => consumptionSeed(useDraftStore.getState().billSplits, peopleIds),
  });
  const consumed = consumption.draft;
  const { heldAmounts, kept } = consumption;
  useEffect(() => {
    if (!active || kept || consumed.included.length === 0) return;
    if (totalCents <= 0 && peopleIds.length < 2) return;
    if (consumed.mode === "equal") {
      splitBillEqually([...consumed.included]);
    } else if (consumed.mode === "percentage") {
      splitBillByBasisPoints(
        consumed.included.map((userId) => ({ userId, basisPoints: consumed.percent.shares[userId] })),
      );
    } else {
      const amounts = totalCents > 0 ? consumed.fixed.shares : heldAmounts;
      splitBillByFixed(consumed.included.map((userId) => ({ userId, amountCents: amounts[userId] })));
    }
  }, [
    active,
    consumed,
    heldAmounts,
    kept,
    peopleIds,
    splitBillByBasisPoints,
    splitBillByFixed,
    splitBillEqually,
    totalCents,
  ]);

  return consumption;
}
