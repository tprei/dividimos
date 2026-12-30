"use client";

import { useState } from "react";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import {
  newAdjustment,
  reviewAdjustments,
  type ReviewAdjustment,
} from "@/expenses/domain/receipt-review";

export const ADD_DISCOUNT_ID = "receipt-add-discount";
export const ADD_FEE_ID = "receipt-add-fee";
export const adjustmentFieldId = (id: number) => `receipt-adjustment-${id}-amount`;

export function useReviewAdjustments(receipt: ScannedReceipt, focus: (selector: string) => void) {
  const [adjustments, setAdjustments] = useState<ReviewAdjustment[]>(() => reviewAdjustments(receipt));

  return {
    adjustments,
    changeAdjustment(id: number, amountText: string) {
      setAdjustments((current) => current.map((line) => (line.id === id ? { ...line, amountText } : line)));
    },
    removeAdjustment(id: number) {
      const removed = adjustments.find((line) => line.id === id);
      setAdjustments((current) => current.filter((line) => line.id !== id));
      focus(`#${removed?.kind === "discount" ? ADD_DISCOUNT_ID : ADD_FEE_ID}`);
    },
    addAdjustment(kind: "discount" | "other_fee", amountCents = 0) {
      const added = newAdjustment(adjustments, kind, amountCents);
      setAdjustments([...adjustments, added]);
      focus(`#${adjustmentFieldId(added.id)}`);
    },
  };
}
