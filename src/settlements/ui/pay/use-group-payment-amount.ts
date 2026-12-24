"use client";

import { useEffect, useState } from "react";
import type { GroupGuestReceipt } from "./group-register-payment-sheet";

interface GroupPaymentAmountOptions {
  guestReceipt: GroupGuestReceipt | undefined;
  capCents: number;
  capped: boolean;
}

export function useGroupPaymentAmount({ guestReceipt, capCents, capped }: GroupPaymentAmountOptions) {
  const [amountCents, setAmountCents] = useState(0);
  const [amountValid, setAmountValid] = useState(true);
  const guestDraft = Boolean(guestReceipt && !guestReceipt.refused && (amountCents > 0 || !amountValid));
  useEffect(() => {
    if (!guestDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guestDraft]);

  // Snap the amount down when the cap itself changes (direction flip,
  // counterparty change, or locking the override back to the debt).
  const capKey = capped ? String(capCents) : "unlocked";
  const [prevCapKey, setPrevCapKey] = useState(capKey);
  if (capKey !== prevCapKey) {
    setPrevCapKey(capKey);
    if (capped && amountCents > capCents) setAmountCents(capCents);
  }

  return { amountCents, setAmountCents, amountValid, setAmountValid, guestDraft };
}

export type GroupPaymentAmount = ReturnType<typeof useGroupPaymentAmount>;
