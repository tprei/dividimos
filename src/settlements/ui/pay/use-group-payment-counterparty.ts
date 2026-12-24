"use client";

import { useState } from "react";
import { directionWithDebt, largestBalanceId } from "@/settlements/domain/payment-pair";
import type { GroupPaymentCounterparty } from "./group-register-payment-sheet";

interface GroupPaymentCounterpartyOptions {
  counterparties: GroupPaymentCounterparty[];
  guest: boolean;
  initialPayerIsSelf: boolean;
}

export function useGroupPaymentCounterparty({ counterparties, guest, initialPayerIsSelf }: GroupPaymentCounterpartyOptions) {
  const [selectedId, setSelectedId] = useState(() => largestBalanceId(counterparties));
  const counterparty = counterparties.find((member) => member.id === selectedId) ?? counterparties[0] ?? null;
  const [payerIsSelf, setPayerIsSelf] = useState(() => !guest && directionWithDebt(counterparty, initialPayerIsSelf));
  // Debt-derived direction only applies until the user picks one themselves.
  const [directionTouched, setDirectionTouched] = useState(false);

  const pickCounterparty = (member: GroupPaymentCounterparty) => {
    setSelectedId(member.id);
    if (!directionTouched) setPayerIsSelf(directionWithDebt(member, payerIsSelf));
  };
  const pickDirection = (next: boolean) => {
    setDirectionTouched(true);
    setPayerIsSelf(next);
  };

  return { counterparty, payerIsSelf, pickCounterparty, pickDirection };
}
