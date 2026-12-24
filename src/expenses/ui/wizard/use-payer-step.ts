"use client";

import { startTransition, useEffect, useState } from "react";
import type { PayerAmount } from "@/expenses/domain/payer-amounts";
import { amountLeftForPayer, evenPayerAmounts, storedPayerAmounts } from "@/expenses/domain/payer-amounts";
import {
  allocatePercentTexts,
  evenPercentTexts,
  percentTextsFromAmounts,
} from "@/expenses/domain/payer-percentages";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";

interface UsePayerStepOptions {
  participants: readonly PayerStepParticipant[];
  payers: readonly PayerAmount[];
  grandTotal: number;
  onSplitPaymentEqually: (userIds: string[]) => void;
  onSetPayerAmount: (userId: string, amountCents: number) => void;
  onRemovePayerEntry: (userId: string) => void;
  onValidityChange?: (valid: boolean) => void;
}

export function usePayerStep({
  participants,
  payers,
  grandTotal,
  onSplitPaymentEqually,
  onSetPayerAmount,
  onRemovePayerEntry,
  onValidityChange,
}: UsePayerStepOptions) {
  const [multiMode, setMultiMode] = useState(payers.length > 1);
  const [paymentInputMode, setPaymentInputMode] = useState<"fixed" | "percentage">("fixed");
  const [choosingSinglePayer, setChoosingSinglePayer] = useState(false);
  const [localAmounts, setLocalAmounts] = useState<Map<string, number>>(() => storedPayerAmounts(payers));
  const [localPercentages, setLocalPercentages] = useState<Map<string, string>>(new Map());
  const [invalidIds, setInvalidIds] = useState<string[]>([]);
  const inputsValid =
    !multiMode ||
    paymentInputMode !== "fixed" ||
    !invalidIds.some((id) => participants.some((person) => person.id === id));
  useEffect(() => {
    onValidityChange?.(inputsValid);
  }, [inputsValid, onValidityChange]);

  const payerMap = new Map(payers.map((p) => [p.userId, p.amountCents]));
  const totalPaid = payers.reduce((sum, p) => sum + p.amountCents, 0);
  const remaining = grandTotal - totalPaid;

  const handleLocalChange = (userId: string, cents: number) => {
    const next = new Map(localAmounts);
    next.set(userId, cents);
    setLocalAmounts(next);
    if (cents > 0) {
      onSetPayerAmount(userId, cents);
    } else {
      onRemovePayerEntry(userId);
    }
  };

  const handleFillRemaining = (userId: string) => {
    const leftForUser = amountLeftForPayer(payers, userId, grandTotal);
    if (leftForUser > 0) {
      const next = new Map(localAmounts);
      next.set(userId, leftForUser);
      setLocalAmounts(next);
      onSetPayerAmount(userId, leftForUser);
    }
  };

  // Percentages only produce payer amounts when they sum to exactly 100%; while
  // they do not, the store must hold no payer set rather than a stale one.
  function changePaymentInputMode(next: "fixed" | "percentage"): void {
    if (next === paymentInputMode) return;
    if (next === "percentage") {
      setLocalPercentages(percentTextsFromAmounts(grandTotal, participants.map((p) => p.id), payerMap));
    } else {
      // While percentages were incomplete the store held no payer set, so
      // fall back to the amounts the user actually typed in fixed mode.
      const stored = storedPayerAmounts(payers);
      setLocalAmounts(stored.size > 0 ? stored : localAmounts);
    }
    setPaymentInputMode(next);
  }

  const applyPercentages = (next: Map<string, string>) => {
    setLocalPercentages(next);
    const allocated = allocatePercentTexts(grandTotal, participants.map((p) => p.id), next);
    startTransition(() => {
      if (!allocated.ok) {
        participants.forEach((p) => onRemovePayerEntry(p.id));
        return;
      }
      participants.forEach((p, index) => {
        const cents = allocated.value[index];
        if (cents > 0) {
          onSetPayerAmount(p.id, cents);
        } else {
          onRemovePayerEntry(p.id);
        }
      });
    });
  };

  const setPercentage = (userId: string, text: string) => {
    const next = new Map(localPercentages);
    next.set(userId, text);
    applyPercentages(next);
  };

  const splitPercentagesEqually = () => {
    const texts = evenPercentTexts(participants.map((p) => p.id));
    if (texts) applyPercentages(texts);
  };

  const splitPaymentEqually = () => {
    const ids = participants.map((p) => p.id);
    const amounts = evenPayerAmounts(grandTotal, ids);
    if (!amounts) return;
    onSplitPaymentEqually(ids);
    setLocalAmounts(amounts);
  };

  const reportInputValidity = (userId: string, valid: boolean) => {
    setInvalidIds((ids) => {
      if (valid === !ids.includes(userId)) return ids;
      return valid ? ids.filter((id) => id !== userId) : [...ids, userId];
    });
  };

  return {
    multiMode,
    setMultiMode,
    paymentInputMode,
    changePaymentInputMode,
    choosingSinglePayer,
    setChoosingSinglePayer,
    localAmounts,
    localPercentages,
    payerMap,
    totalPaid,
    remaining,
    handleLocalChange,
    handleFillRemaining,
    setPercentage,
    splitPercentagesEqually,
    splitPaymentEqually,
    reportInputValidity,
  };
}
