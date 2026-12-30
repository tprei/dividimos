"use client";

import { useState } from "react";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";

interface GroupPaymentAmountOptions {
  liveDebtCents: number;
  /** The most that can be paid once the debt is no longer the limit. Null for any amount. */
  overpayLimitCents: number | null;
  refused: boolean;
  confirming: boolean;
}

export function useGroupPaymentAmount({
  liveDebtCents, overpayLimitCents, refused, confirming,
}: GroupPaymentAmountOptions) {
  // Null while the amount is simply the whole debt, which nobody typed and nobody loses by closing.
  const [chosenCents, setChosenCents] = useState<number | null>(null);
  const [amountValid, setAmountValid] = useState(true);
  const [overpaying, setOverpaying] = useState(false);
  // The optimistic ledger settles the debt before the server answers, so a sent payment keeps its own numbers.
  const [sent, setSent] = useState<{ debtCents: number; amountCents: number } | null>(null);

  const uncapped = overpaying && !refused && overpayLimitCents === null;
  const limitCents = overpaying && overpayLimitCents !== null ? overpayLimitCents : liveDebtCents;
  const wanted = chosenCents ?? limitCents;
  const live = { debtCents: limitCents, amountCents: uncapped ? wanted : Math.min(wanted, limitCents) };
  const { debtCents, amountCents } = confirming && sent !== null ? sent : live;

  const hasDraft = !refused && (chosenCents !== null || !amountValid);
  useUnsavedWarning(hasDraft);

  const startOver = () => {
    setChosenCents(null);
    setAmountValid(true);
  };

  return {
    debtCents,
    amountCents,
    amountValid,
    overpaying,
    uncapped,
    hasDraft,
    setChosenCents,
    setAmountValid,
    startOver,
    setOverpaying,
    keepSent: () => setSent(live),
  };
}

export type GroupPaymentAmount = ReturnType<typeof useGroupPaymentAmount>;
