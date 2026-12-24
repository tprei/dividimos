"use client";

import { useEffect, useState, type RefObject } from "react";
import { hasSeveralUnits } from "@/expenses/domain/claim-mode";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { replaceLinesByOrigin } from "@/expenses/domain/receipt-lines";
import {
  blankRow,
  combinedRow,
  isBlankRow,
  isRowValid,
  nextOrigin,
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
import { useBackHandler } from "@/shared/device/use-back-handler";
import { todayIsoDate } from "@/shared/kernel/dates";

export const ADD_ITEM_ID = "receipt-add-item";
const FIRST_PROBLEM = 'input[aria-invalid="true"], [aria-invalid="true"] input';

export function useReceiptReview(
  receipt: ScannedReceipt,
  initialOccurredOn: string | undefined,
  cardRef: RefObject<HTMLDivElement | null>,
) {
  const [rows, setRows] = useState(() => reviewRows(receipt));
  const items = rows.map((row) => row.item);
  const splitModes = useSplitModeReview(items);
  const [combineAnswered, setCombineAnswered] = useState(false);
  const [merchant, setMerchant] = useState(receipt.merchant ?? "");
  const [occurredOn, setOccurredOn] = useState(initialOccurredOn || todayIsoDate);
  const [serviceFee, setServiceFee] = useState(() => serviceFeeInput(receipt.serviceFeeBasisPoints));
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [roomAsked, setRoomAsked] = useState(false);
  const [problemsShown, setProblemsShown] = useState(false);
  const [modesNeeded, setModesNeeded] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ selector: string } | null>(null);
  useEffect(() => {
    if (focusRequest !== null) cardRef.current?.querySelector<HTMLElement>(focusRequest.selector)?.focus();
  }, [focusRequest, cardRef]);

  const totals = reviewTotals(rows, { serviceFee, fixedFeesCents: receipt.fixedFeesCents, occurredOn });
  const chosenModes = roomModes(rows, splitModes.modes);

  function focusOn(part: "edit" | "editor" | "name" | "combined" | "combine", index: number) {
    setFocusRequest({ selector: `#receipt-item-${index}-${part}` });
  }

  function changeRow(index: number, change: (row: ReviewRow) => ReviewRow) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? change(row) : row)));
  }

  function dropRow(index: number) {
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
    splitModes.onRemoveLine(index);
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
    setRoomAsked(false);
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

  function addRow() {
    if (openIndex !== null && isBlankRow(rows[openIndex])) {
      focusOn("name", openIndex);
      return;
    }
    const origin = nextOrigin(rows, receipt);
    setProblemsShown(false);
    setRows([...rows, blankRow(origin)]);
    splitModes.onAddLine(origin);
    setOpenIndex(rows.length);
    focusOn("name", rows.length);
  }

  function showFirstProblem({ room }: { room: boolean }) {
    if (rows.length === 0) {
      addRow();
      return;
    }
    setProblemsShown(true);
    setModesNeeded(room);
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
      splitModes.onCombineLines(indexes);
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
      splitModes.onSeparateLine(index);
      setOpenIndex(null);
      focusOn("edit", index);
    },
  });

  return {
    roomAsked,
    setRoomAsked,
    rows,
    combinations,
    splitModes,
    chosenModes,
    needsModes: rows.some((row) => hasSeveralUnits(row.item.quantity)),
    problemsShown,
    modesNeeded,
    showFirstProblem,
    merchant,
    setMerchant,
    occurredOn,
    setOccurredOn,
    serviceFee,
    setServiceFee: (text: string) => setServiceFee(text.replace(/[^\d,.]/g, "")),
    totals,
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
            serviceFeeBasisPoints: totals.serviceFeeBasisPoints,
            totalCents: totals.totalCents,
          }
        : null,
  };
}

export type ReceiptReview = ReturnType<typeof useReceiptReview>;
