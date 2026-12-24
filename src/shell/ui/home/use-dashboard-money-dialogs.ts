"use client";

import { useState } from "react";
import { recordSettlement } from "@/settlements/application/save-payment";
import { haptics } from "@/shared/device/haptics";
import { RequestError } from "@/shared/kernel/request-error";
import type { DebtRow } from "@/groups/domain/debts";
import type { Me } from "@/people/domain/person";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";

export function useDashboardMoneyDialogs(me: Me | null, ownPix: OwnPixStatus) {
  const [selectedDebt, setSelectedDebt] = useState<DebtRow | null>(null);
  const [debtAnchor, setDebtAnchor] = useState<HTMLElement | null>(null);
  const [pixTarget, setPixTarget] = useState<{
    debt: DebtRow;
    mode: "pay" | "collect";
    /** Set when the code was copied on an earlier visit. */
    resume?: { cents?: number };
  } | null>(null);
  const [guestReceipt, setGuestReceipt] = useState<{
    groupId: string;
    creditorId: string;
    id: string;
    name: string;
  } | null>(null);
  const [quickChargeOpen, setQuickChargeOpen] = useState(false);
  const [quickChargeAnchor, setQuickChargeAnchor] =
    useState<HTMLElement | null>(null);
  const [missingKeyOpen, setMissingKeyOpen] = useState(false);

  const selectDebt = (row: DebtRow, anchor: HTMLButtonElement) => {
    setDebtAnchor(anchor);
    setSelectedDebt(row);
  };

  const handleMarkPaid = async (amountCents: number, operationId: string) => {
    if (!me || !pixTarget) throw new RequestError("unauthenticated");
    const { debt, mode } = pixTarget;
    await recordSettlement({
      groupId: debt.groupId,
      operationId,
      from: { kind: "user", id: mode === "pay" ? me.id : debt.counterpartyId },
      toUserId: mode === "pay" ? debt.counterpartyId : me.id,
      amountCents,
    });
  };

  const openPay = (row: DebtRow) => {
    setSelectedDebt(null);
    setPixTarget({ debt: row, mode: "pay" });
  };

  const openCollect = (row: DebtRow) => {
    setSelectedDebt(null);
    setPixTarget({ debt: row, mode: "collect" });
  };

  const openQuickCharge = (event: React.MouseEvent<HTMLButtonElement>) => {
    haptics.tap();
    setQuickChargeAnchor(event.currentTarget);
    setSelectedDebt(null);
    if (ownPix.kind === "missing" || ownPix.kind === "invalid") {
      setMissingKeyOpen(true);
      return;
    }
    setQuickChargeOpen(true);
  };

  return {
    selectedDebt,
    setSelectedDebt,
    debtAnchor,
    selectDebt,
    pixTarget,
    setPixTarget,
    guestReceipt,
    setGuestReceipt,
    quickChargeOpen,
    setQuickChargeOpen,
    quickChargeAnchor,
    missingKeyOpen,
    setMissingKeyOpen,
    handleMarkPaid,
    openPay,
    openCollect,
    openQuickCharge,
  };
}

export type DashboardMoneyDialogsState = ReturnType<typeof useDashboardMoneyDialogs>;
