"use client";

import { useMemo, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { directionWithDebt, largestBalanceId } from "@/settlements/domain/payment-pair";
import type { GroupGuestReceipt, GroupPaymentCounterparty } from "./group-register-payment-sheet";

interface GroupPaymentCounterpartyOptions {
  counterparties: GroupPaymentCounterparty[];
  guestReceipt: GroupGuestReceipt | undefined;
  initialPayerIsSelf: boolean;
}

export function useGroupPaymentCounterparty({
  counterparties,
  guestReceipt,
  initialPayerIsSelf,
}: GroupPaymentCounterpartyOptions) {
  const [selectedId, setSelectedId] = useState(() => largestBalanceId(counterparties));
  const [payerIsSelf, setPayerIsSelf] = useState(() =>
    guestReceipt ? false : directionWithDebt(
      counterparties.find((member) => member.id === selectedId) ?? null,
      initialPayerIsSelf,
    ),
  );
  // Debt-derived direction only applies until the user picks one themselves.
  const [directionTouched, setDirectionTouched] = useState(false);

  const counterparty = useMemo(
    () =>
      counterparties.find((member) => member.id === selectedId) ??
      counterparties[0] ??
      null,
    [counterparties, selectedId],
  );

  const [allowOverpay, setAllowOverpay] = useState(false);

  const pickCounterparty = (member: GroupPaymentCounterparty) => {
    if (member.id === counterparty?.id) return;
    haptics.selectionChanged();
    setSelectedId(member.id);
    // The overpay override belongs to the pair, not the sheet.
    setAllowOverpay(false);
    if (!directionTouched) {
      setPayerIsSelf(directionWithDebt(member, payerIsSelf));
    }
  };
  const pickDirection = (next: boolean) => {
    if (next === payerIsSelf) return;
    haptics.selectionChanged();
    setDirectionTouched(true);
    setPayerIsSelf(next);
  };

  return { counterparty, payerIsSelf, allowOverpay, setAllowOverpay, pickCounterparty, pickDirection };
}

export type GroupCounterpartyState = ReturnType<typeof useGroupPaymentCounterparty>;
