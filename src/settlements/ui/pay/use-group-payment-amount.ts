"use client";

import { useState } from "react";
import type { UnansweredPayment } from "@/settlements/application/landed-payments";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";

interface GroupPaymentAmountOptions {
  liveDebtCents: number;
  /** A payment between the two that was sent without an answer. The sheet starts from it, so it is sent again as it was. */
  unanswered: UnansweredPayment | null;
  refused: boolean;
  confirming: boolean;
}

export function useGroupPaymentAmount({ liveDebtCents, unanswered, refused, confirming }: GroupPaymentAmountOptions) {
  // Null while the amount is simply what the sheet started with, which nobody typed and nobody loses by closing.
  const [chosenCents, setChosenCents] = useState<number | null>(null);
  const [amountValid, setAmountValid] = useState(true);
  const [chosenOverpaying, setOverpaying] = useState<boolean | null>(null);
  const overpaying = chosenOverpaying ?? unanswered?.allowOverpay ?? false;
  // The optimistic ledger settles the debt before the server answers, so a sent payment keeps its own numbers.
  const [sent, setSent] = useState<{ debtCents: number; amountCents: number } | null>(null);

  const uncapped = overpaying && !refused;
  const wanted = chosenCents ?? unanswered?.amountCents ?? liveDebtCents;
  const live = { debtCents: liveDebtCents, amountCents: uncapped ? wanted : Math.min(wanted, liveDebtCents) };
  const { debtCents, amountCents } = confirming && sent !== null ? sent : live;

  const hasDraft = !refused && (chosenCents !== null || !amountValid);
  useUnsavedWarning(hasDraft);

  const startOver = () => {
    setChosenCents(null);
    setAmountValid(true);
  };
  // The overpay override belongs to the pair, not the sheet.
  const startWithOtherPerson = () => {
    startOver();
    setOverpaying(null);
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
    startWithOtherPerson,
    setOverpaying,
    keepSent: () => setSent(live),
  };
}

export type GroupPaymentAmount = ReturnType<typeof useGroupPaymentAmount>;
