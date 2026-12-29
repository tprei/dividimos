"use client";

import { useState } from "react";
import { haptics } from "@/shared/device/haptics";
import type { DebtRow } from "@/groups/domain/debts";
import type { CopiedPix } from "@/settlements/domain/copied-pix";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";

export function useDashboardMoneyDialogs(ownPix: OwnPixStatus) {
  const [selectedDebt, setSelectedDebt] = useState<DebtRow | null>(null);
  const [debtAnchor, setDebtAnchor] = useState<HTMLElement | null>(null);
  const [pixTarget, setPixTarget] = useState<{
    debt: DebtRow;
    mode: "pay" | "collect";
    /** Set when the code was copied on an earlier visit. */
    resume?: { cents?: number };
    /** The bill's copy being confirmed, with its amount opened. */
    copied?: CopiedPix & { billExpenseId: string; cents: number };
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
    openPay,
    openCollect,
    openQuickCharge,
  };
}

export type DashboardMoneyDialogsState = ReturnType<typeof useDashboardMoneyDialogs>;
