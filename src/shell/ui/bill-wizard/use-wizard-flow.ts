"use client";

import { useReducer } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { isContactPickerSupported } from "@/people/infrastructure/phone-contacts";
import type { Me } from "@/people/domain/person";
import { useClientOnly, useMounted } from "@/shared/device/use-client-only";
import { NEW_BILL, wizardFlow } from "./wizard-flow";

export function useWizardFlow(me: Me | null) {
  const [state, dispatch] = useReducer(wizardFlow, NEW_BILL);
  const createGroupEnabled = useDraftStore((s) => s.createGroupEnabled);
  const createGroupName = useDraftStore((s) => s.createGroupName);
  const setCreateGroupEnabled = useDraftStore((s) => s.setCreateGroupEnabled);
  const setCreateGroupName = useDraftStore((s) => s.setCreateGroupName);
  const mounted = useMounted();
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me?.id ?? "");

  return {
    ...state,
    dispatch,
    createGroupEnabled,
    createGroupName,
    setCreateGroupEnabled,
    setCreateGroupName,
    mounted,
    hasContactPicker,
    confirmations,
    updateConfirmations,
  };
}

export type WizardFlow = ReturnType<typeof useWizardFlow>;
