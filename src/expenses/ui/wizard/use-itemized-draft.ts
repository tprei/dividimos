"use client";

import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDraftStore } from "@/expenses/application/draft-store";
import { parseExpenseCentsText, parseServiceFeeBasisPointsText } from "@/shared/kernel/decimal-text";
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

export function useItemizedDraft() {
  return useDraftStore(
    useShallow((state) => ({
      expense: state.expense,
      occurredOn: state.occurredOn,
      participants: state.participants,
      guests: state.guests,
      items: state.items,
      splits: state.splits,
      payers: state.payers,
      groupPick: state.groupPick,
      updateExpense: state.updateExpense,
      updateItem: state.updateItem,
      setOccurredOn: state.setOccurredOn,
      removeItem: state.removeItem,
      addItem: state.addItem,
      setItemDivision: state.setItemDivision,
      unassignItem: state.unassignItem,
      assignItemsEqually: state.assignItemsEqually,
      setPayerFull: state.setPayerFull,
      splitPaymentEqually: state.splitPaymentEqually,
      setPayerAmount: state.setPayerAmount,
      removePayerEntry: state.removePayerEntry,
      getGrandTotal: state.getGrandTotal,
      getParticipantTotal: state.getParticipantTotal,
    })),
  );
}

/** The amounts as typed. The draft only takes the ones that are valid. */
export function useItemizedInputs({ expense, items, updateExpense, updateItem }: ReturnType<typeof useItemizedDraft>) {
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [serviceFeeInput, setServiceFeeInput] = useState(() => serviceFeeText(expense?.serviceFeeBasisPoints ?? 0));

  function changeAmount(itemId: string, text: string) {
    setAmountInputs((current) => ({ ...current, [itemId]: text }));
    const item = items.find((candidate) => candidate.id === itemId);
    const amounts = item && lineAmounts(text, item.quantity);
    if (amounts) updateItem(itemId, amounts);
  }

  function changeServiceFee(text: string) {
    setServiceFeeInput(text);
    const parsed = parseServiceFeeBasisPointsText(text);
    if (!parsed.ok) return;
    updateExpense({ serviceFeeBasisPoints: parsed.value, serviceFeePercent: parsed.value / 100 });
  }

  return {
    amountInputs,
    changeAmount,
    invalidAmountIds: items
      .filter((item) => amountInputs[item.id] !== undefined && lineAmounts(amountInputs[item.id], item.quantity) === null)
      .map((item) => item.id),
    serviceFeeInput,
    changeServiceFee,
  };
}
