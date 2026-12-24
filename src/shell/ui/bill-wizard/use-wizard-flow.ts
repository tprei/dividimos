"use client";

import { useReducer } from "react";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { isContactPickerSupported } from "@/people/infrastructure/phone-contacts";
import type { Me } from "@/people/domain/person";
import { useClientOnly, useMounted } from "@/shared/device/use-client-only";
import { NEW_BILL, canGoBack, wizardFlow } from "./wizard-flow";

export function useWizardFlow(me: Me | null) {
  const [state, dispatch] = useReducer(wizardFlow, NEW_BILL);
  const mounted = useMounted();
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me?.id ?? "");

  return {
    ...state,
    canGoBack: canGoBack(state),
    dispatch,
    mounted,
    hasContactPicker,
    confirmations,
    updateConfirmations,
  };
}

export type WizardFlow = ReturnType<typeof useWizardFlow>;
