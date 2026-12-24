"use client";

import { useEffect, useRef } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { WizardInitInput } from "./use-wizard-init";

export function useEntryStepInit({
  modes,
  onSetBillType,
  onSetStep,
}: Pick<WizardInitInput, "modes" | "onSetBillType" | "onSetStep">) {
  const voiceStepRef = useRef(false);

  useEffect(() => {
    const stepParam = modes.entryStep;
    if (!stepParam || voiceStepRef.current) return;
    if (stepParam !== "payer" && stepParam !== "participants") return;
    const storeState = useDraftStore.getState();
    if (storeState.expense) {
      voiceStepRef.current = true;
      onSetBillType(storeState.expense.expenseType);
      onSetStep(stepParam);
    }
  }, [modes.entryStep, onSetBillType, onSetStep]);
}
