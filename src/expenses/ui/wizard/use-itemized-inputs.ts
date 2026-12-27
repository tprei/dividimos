"use client";

import { useState } from "react";
import type { DraftState } from "@/expenses/application/draft-store";
import { parseServiceFeeInput } from "@/expenses/domain/service-fee-input";
import { parseExpenseCentsText } from "@/shared/kernel/decimal-text";
import { unitPriceCentsForLineTotal } from "@/shared/kernel/quantity";

function serviceFeeText(basisPoints: number): string {
  return String(basisPoints / 100).replace(".", ",");
}

/** What a typed line total means for the item, or null while it is not a valid amount. */
function lineAmounts(text: string, quantity: number) {
  const parsed = parseExpenseCentsText(text, { format: "plain_decimal", zeroPolicy: "positive" });
  if (!parsed.ok) return null;
  const unitPriceCents = unitPriceCentsForLineTotal(quantity, parsed.value);
  return unitPriceCents === null ? null : { unitPriceCents, totalPriceCents: parsed.value };
}

/** The amounts as typed. The draft only takes the ones that are valid. */
export function useItemizedInputs({
  expense, items, updateExpense, updateItem,
}: Pick<DraftState, "expense" | "items" | "updateExpense" | "updateItem">) {
  const [typed, setTyped] = useState<Record<string, { text: string; totalCents: number }>>({});
  const basisPoints = expense?.serviceFeeBasisPoints ?? 0;
  const [serviceFee, setServiceFee] = useState({ text: serviceFeeText(basisPoints), basisPoints });

  function changeAmount(itemId: string, text: string) {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    const amounts = lineAmounts(text, item.quantity);
    const totalCents = amounts?.totalPriceCents ?? item.totalPriceCents;
    setTyped((current) => ({ ...current, [itemId]: { text, totalCents } }));
    if (amounts) updateItem(itemId, amounts);
  }

  const amountInputs: Record<string, string> = {};
  for (const item of items) {
    const entry = typed[item.id];
    if (entry?.totalCents === item.totalPriceCents) amountInputs[item.id] = entry.text;
  }

  function changeServiceFee(text: string) {
    const parsed = parseServiceFeeInput(text);
    if (!parsed.ok) {
      updateExpense({ unreadServiceFee: text });
      return;
    }
    setServiceFee({ text, basisPoints: parsed.value });
    updateExpense({
      serviceFeeBasisPoints: parsed.value,
      serviceFeePercent: parsed.value / 100,
      unreadServiceFee: undefined,
    });
  }

  const readServiceFee = serviceFee.basisPoints === basisPoints ? serviceFee.text : serviceFeeText(basisPoints);
  const serviceFeeInvalid = items.length > 0 && expense?.unreadServiceFee !== undefined;
  const invalidAmountIds = items
    .filter((item) => amountInputs[item.id] !== undefined && lineAmounts(amountInputs[item.id], item.quantity) === null)
    .map((item) => item.id);

  return {
    amountInputs,
    changeAmount,
    invalidAmountIds,
    serviceFeeInput: expense?.unreadServiceFee ?? readServiceFee,
    serviceFeeInvalid,
    changeServiceFee,
    valid: invalidAmountIds.length === 0 && !serviceFeeInvalid,
  };
}

export type ItemizedInputs = ReturnType<typeof useItemizedInputs>;
