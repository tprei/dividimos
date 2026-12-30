"use client";

import { useEffect, useState, type RefObject } from "react";
import { centsText } from "@/expenses/domain/item-division";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { receiptCharges } from "@/expenses/domain/receipt-charges";
import { replaceLinesByOrigin } from "@/expenses/domain/receipt-lines";
import {
  asksServiceRate,
  blankRow,
  combinedRow,
  correctedAdjustments,
  isBlankRow,
  isRowValid,
  nextOrigin,
  receiptDifference,
  reviewRows,
  reviewTotals,
  serviceFeeInput,
  withAmount,
  withName,
  withQuantity,
  type ReviewRow,
} from "@/expenses/domain/receipt-review";
import { receiptCombinations } from "@/expenses/ui/receipt/receipt-combinations";
import { useReviewAdjustments } from "@/expenses/ui/receipt/use-review-adjustments";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { todayIsoDate } from "@/shared/kernel/dates";

export const ADD_ITEM_ID = "receipt-add-item";
const FIRST_PROBLEM = 'input[aria-invalid="true"]';

export function useReceiptReview(
  receipt: ScannedReceipt,
  initialOccurredOn: string | undefined,
  cardRef: RefObject<HTMLDivElement | null>,
) {
  const [rows, setRows] = useState(() => reviewRows(receipt));
  const items = rows.map((row) => row.item);
  const [combineAnswered, setCombineAnswered] = useState(false);
  const [merchant, setMerchant] = useState(receipt.merchant ?? "");
  const [occurredOn, setOccurredOn] = useState(initialOccurredOn || todayIsoDate);
  const [serviceFee, setServiceFee] = useState(() =>
    serviceFeeInput(receiptCharges(receipt.adjustments).serviceFeeBasisPoints),
  );
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [problemsShown, setProblemsShown] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ selector: string } | null>(null);
  useEffect(() => {
    if (focusRequest !== null) cardRef.current?.querySelector<HTMLElement>(focusRequest.selector)?.focus();
  }, [focusRequest, cardRef]);

  const { adjustments, addAdjustment, ...adjusting } = useReviewAdjustments(receipt, (selector) =>
    setFocusRequest({ selector }),
  );
  const totals = reviewTotals(rows, adjustments, { serviceFee, occurredOn });

  function focusOn(part: "edit" | "editor" | "name" | "combined" | "combine", index: number) {
    setFocusRequest({ selector: `#receipt-item-${index}-${part}` });
  }

  function changeRow(index: number, change: (row: ReviewRow) => ReviewRow) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? change(row) : row)));
  }

  function dropRow(index: number) {
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
  }

  function removeRow(index: number) {
    dropRow(index);
    setOpenIndex(null);
    if (rows.length === 1) setFocusRequest({ selector: `#${ADD_ITEM_ID}` });
    else focusOn("edit", Math.min(index, rows.length - 2));
  }

  function openRow(index: number) {
    if (openIndex !== null && isBlankRow(rows[openIndex])) {
      dropRow(openIndex);
      const shifted = index > openIndex ? index - 1 : index;
      setOpenIndex(shifted);
      focusOn("editor", shifted);
      return;
    }
    setOpenIndex(index);
    focusOn("editor", index);
  }

  function closeRow() {
    if (openIndex === null) return;
    if (isBlankRow(rows[openIndex])) {
      dropRow(openIndex);
      setFocusRequest({ selector: `#${ADD_ITEM_ID}` });
    } else {
      focusOn("edit", openIndex);
    }
    setOpenIndex(null);
  }
  useBackHandler(openIndex !== null, closeRow);

  function addRow(amountCents = 0) {
    const filled = (row: ReviewRow) => (amountCents > 0 ? withAmount(row, centsText(amountCents)) : row);
    if (openIndex !== null && isBlankRow(rows[openIndex])) {
      changeRow(openIndex, filled);
      focusOn("name", openIndex);
      return;
    }
    const origin = nextOrigin(rows, receipt);
    setProblemsShown(false);
    setRows([...rows, filled(blankRow(origin))]);
    setOpenIndex(rows.length);
    focusOn("name", rows.length);
  }

  function goToItems() {
    if (rows.length === 0) addRow();
    else focusOn(openIndex === 0 ? "editor" : "edit", 0);
  }

  function showFirstProblem() {
    if (rows.length === 0) {
      addRow();
      return;
    }
    setProblemsShown(true);
    const broken = rows.findIndex((row) => !isRowValid(row));
    if (broken !== -1) setOpenIndex(broken);
    setFocusRequest({ selector: FIRST_PROBLEM });
  }

  const combinations = receiptCombinations(rows, {
    answered: combineAnswered,
    onCombine(indexes) {
      setRows((current) =>
        replaceLinesByOrigin(current, indexes, [combinedRow(indexes.map((index) => current[index]))]),
      );
      setCombineAnswered(true);
      setOpenIndex(null);
      focusOn("combined", indexes[0]);
    },
    onKeepSeparate(index) {
      setCombineAnswered(true);
      focusOn("combine", index);
    },
    onSeparate(index) {
      setRows((current) => replaceLinesByOrigin(current, [index], current[index].members));
      setOpenIndex(null);
      focusOn("edit", index);
    },
  });

  return {
    rows,
    combinations,
    problemsShown,
    showFirstProblem,
    merchant,
    setMerchant,
    occurredOn,
    setOccurredOn,
    serviceFee,
    setServiceFee: (text: string) => setServiceFee(text.replace(/[^\d,.]/g, "")),
    totals,
    asksServiceRate: asksServiceRate(receipt),
    difference: receiptDifference(receipt, totals),
    adjustments,
    ...adjusting,
    addAdjustment(...added: Parameters<typeof addAdjustment>) {
      setProblemsShown(false);
      addAdjustment(...added);
    },
    goToItems,
    openIndex,
    openRow,
    closeRow,
    addRow,
    changeName: (index: number, name: string) => changeRow(index, (row) => withName(row, name)),
    changeAmount: (index: number, text: string) => changeRow(index, (row) => withAmount(row, text)),
    changeQuantity: (index: number, quantity: number) => changeRow(index, (row) => withQuantity(row, quantity)),
    removeRow,
    corrected: (): ScannedReceipt | null =>
      totals.valid && totals.serviceFeeBasisPoints !== null
        ? {
            ...receipt,
            merchant: merchant.trim() || null,
            items,
            adjustments: correctedAdjustments(receipt, adjustments, totals),
            totalCents: totals.totalCents,
          }
        : null,
  };
}

export type ReceiptReview = ReturnType<typeof useReceiptReview>;
