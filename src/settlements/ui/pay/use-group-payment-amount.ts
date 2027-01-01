"use client";

import { useState } from "react";
import type { UnansweredPayment } from "@/settlements/application/landed-payments";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";

interface GroupPaymentAmountOptions {
  /** What is open between the two. With nothing open, the person types the amount: it may be recorded already. */
  pairDebtCents: number;
  /** All the payer owes in the group, whoever it is owed to: the most a payment can be. */
  groupDebtCents: number;
  /** A payment between the two that was sent without an answer. The sheet starts from it, so it is sent again as it was. */
  unanswered: UnansweredPayment | null;
  refused: boolean;
  confirming: boolean;
}

export function useGroupPaymentAmount({
  pairDebtCents,
  groupDebtCents,
  unanswered,
  refused,
  confirming,
}: GroupPaymentAmountOptions) {
  // Null while the amount is simply what the sheet started with, which nobody typed and nobody loses by closing.
  const [chosenCents, setChosenCents] = useState<number | null>(null);
  const [amountValid, setAmountValid] = useState(true);
  // The optimistic ledger settles the debt before the server answers, so a sent payment keeps its own numbers.
  const [sent, setSent] = useState<{ debtCents: number; limitCents: number; amountCents: number } | null>(null);

  const resentCents = unanswered?.allowOverpay && !refused ? unanswered.amountCents : 0;
  const limitCents = Math.max(pairDebtCents, groupDebtCents, resentCents);
  const live = {
    debtCents: pairDebtCents,
    limitCents,
    amountCents: Math.min(chosenCents ?? unanswered?.amountCents ?? pairDebtCents, limitCents),
  };
  const shown = confirming && sent !== null ? sent : live;

  const hasDraft = !refused && (chosenCents !== null || !amountValid);
  useUnsavedWarning(hasDraft);

  return {
    ...shown,
    amountValid,
    hasDraft,
    /** A payment that also covers what the payer owes other people says so to the ledger. */
    allowOverpay:
      live.amountCents > pairDebtCents ||
      (unanswered?.allowOverpay === true && live.amountCents === unanswered.amountCents),
    setChosenCents,
    setAmountValid,
    startOver: () => {
      setChosenCents(null);
      setAmountValid(true);
    },
    keepSent: () => setSent(live),
  };
}

export type GroupPaymentAmount = ReturnType<typeof useGroupPaymentAmount>;
