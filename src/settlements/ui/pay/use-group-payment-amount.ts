"use client";

import { useEffect, useState } from "react";

interface GroupPaymentAmountOptions {
  liveDebtCents: number;
  refused: boolean;
  confirming: boolean;
}

export function useGroupPaymentAmount({ liveDebtCents, refused, confirming }: GroupPaymentAmountOptions) {
  // Null while the amount is simply the whole debt, which nobody typed and nobody loses by closing.
  const [chosenCents, setChosenCents] = useState<number | null>(null);
  const [amountValid, setAmountValid] = useState(true);
  const [overpaying, setOverpaying] = useState(false);
  // The optimistic ledger settles the debt before the server answers, so a sent payment keeps its own numbers.
  const [sent, setSent] = useState<{ debtCents: number; amountCents: number } | null>(null);

  const uncapped = overpaying && !refused;
  const wanted = chosenCents ?? liveDebtCents;
  const live = { debtCents: liveDebtCents, amountCents: uncapped ? wanted : Math.min(wanted, liveDebtCents) };
  const { debtCents, amountCents } = confirming && sent !== null ? sent : live;

  const hasDraft = !refused && (chosenCents !== null || !amountValid);
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);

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
