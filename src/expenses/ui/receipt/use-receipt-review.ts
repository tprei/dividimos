"use client";

import { useEffect, useState } from "react";
import { hasSeveralUnits } from "@/expenses/domain/claim-mode";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { replaceLinesByOrigin } from "@/expenses/domain/receipt-lines";
import {
  combinedRow,
  reviewRows,
  reviewTotals,
  roomModes,
  serviceFeeInput,
  withAmount,
  withName,
  withQuantity,
  type ReviewRow,
} from "@/expenses/domain/receipt-review";
import { receiptCombinations } from "@/expenses/ui/receipt/receipt-combinations";
import { useSplitModeReview } from "@/expenses/ui/wizard/use-split-mode-review";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import { useBackHandler } from "@/shared/device/use-back-handler";

/** The scanned receipt while the person corrects it. */
export function useReceiptReview(receipt: ScannedReceipt, initialOccurredOn: string | undefined) {
  const [rows, setRows] = useState(() => reviewRows(receipt));
  const items = rows.map((row) => row.item);
  const splitModes = useSplitModeReview(items);
  const [combineAnswered, setCombineAnswered] = useState(false);
  const [merchant, setMerchant] = useState(receipt.merchant ?? "");
  const [occurredOn, setOccurredOn] = useState(initialOccurredOn || todayIsoDate);
  const [serviceFee, setServiceFee] = useState(() => serviceFeeInput(receipt.serviceFeeBasisPoints));
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  useBackHandler(openIndex !== null, () => setOpenIndex(null));
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (focusRequest !== null) document.getElementById(focusRequest.id)?.focus();
  }, [focusRequest]);

  const totals = reviewTotals(rows, { serviceFee, fixedFeesCents: receipt.fixedFeesCents, occurredOn });

  function changeRow(index: number, change: (row: ReviewRow) => ReviewRow) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? change(row) : row)));
  }

  function removeRow(index: number) {
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
    splitModes.onRemoveLine(index);
    setOpenIndex(null);
  }

  const combinations = receiptCombinations(rows, {
    answered: combineAnswered,
    onCombine(indexes) {
      setRows((current) =>
        replaceLinesByOrigin(current, indexes, [combinedRow(indexes.map((index) => current[index]))]),
      );
      splitModes.onCombineLines(indexes);
      setCombineAnswered(true);
      setOpenIndex(null);
      setFocusRequest({ id: `receipt-item-${indexes[0]}-combined` });
    },
    onKeepSeparate(index) {
      setCombineAnswered(true);
      setFocusRequest({ id: `receipt-item-${index}-combine` });
    },
    onSeparate(index) {
      setRows((current) => replaceLinesByOrigin(current, [index], current[index].members));
      splitModes.onSeparateLine(index);
      setOpenIndex(null);
      setFocusRequest({ id: `receipt-item-${index}-edit` });
    },
  });

  return {
    rows,
    combinations,
    splitModes,
    /** Null while some line with several units has no mode yet. */
    chosenModes: roomModes(rows, splitModes.modes),
    needsModes: rows.some((row) => hasSeveralUnits(row.item.quantity)),
    merchant,
    setMerchant,
    occurredOn,
    setOccurredOn,
    serviceFee,
    setServiceFee: (text: string) => setServiceFee(text.replace(/[^\d,.]/g, "")),
    totals,
    openIndex,
    toggleRow: (index: number) => setOpenIndex((current) => (current === index ? null : index)),
    changeName: (index: number, name: string) => changeRow(index, (row) => withName(row, name)),
    changeAmount: (index: number, text: string) => changeRow(index, (row) => withAmount(row, text)),
    changeQuantity: (index: number, quantity: number) => changeRow(index, (row) => withQuantity(row, quantity)),
    removeRow,
    /** The corrected receipt, or null while something in it is not valid. */
    corrected: (): ScannedReceipt | null =>
      totals.valid && totals.serviceFeeBasisPoints !== null
        ? {
            ...receipt,
            merchant: merchant.trim() || null,
            items,
            serviceFeeBasisPoints: totals.serviceFeeBasisPoints,
            totalCents: totals.totalCents,
          }
        : null,
  };
}

export type ReceiptReview = ReturnType<typeof useReceiptReview>;
