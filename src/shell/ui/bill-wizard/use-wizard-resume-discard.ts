"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import {
  clearDraftIntent,
  readDraftIntent,
} from "@/expenses/infrastructure/draft-intent-storage";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow-state";
import type { WizardTypeScan } from "./use-wizard-type-scan";
import type { WizardVoice } from "./use-wizard-voice";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardResumeDiscardInput {
  store: WizardData["store"];
  pendingSave: WizardData["pendingSave"];
  flow: Pick<
    WizardFlow,
    | "mounted"
    | "step"
    | "discardDialogMode"
    | "pendingType"
    | "pendingVoice"
    | "setBillType"
    | "setStep"
    | "setIsEditing"
    | "setResumedEditExpenseId"
    | "setEditBase"
    | "setPendingType"
    | "setPendingVoice"
    | "setDiscardDialogMode"
    | "setDiscardDialogOpen"
    | "setDismissedThisMount"
  >;
  applyTypeSelect: WizardTypeScan["applyTypeSelect"];
  applyVoiceConfirm: WizardVoice["applyVoiceConfirm"];
}

export function useWizardResumeDiscard({
  store,
  pendingSave,
  flow,
  applyTypeSelect,
  applyVoiceConfirm,
}: UseWizardResumeDiscardInput) {
  const {
    mounted,
    step,
    discardDialogMode,
    pendingType,
    pendingVoice,
    setBillType,
    setStep,
    setIsEditing,
    setResumedEditExpenseId,
    setEditBase,
    setPendingType,
    setPendingVoice,
    setDiscardDialogMode,
    setDiscardDialogOpen,
    setDismissedThisMount,
  } = flow;

  const handleResumeDraft = useCallback(() => {
    const liveStore = useDraftStore.getState();
    const draft = liveStore.expense;
    if (!draft) return;

    setBillType(draft.expenseType);
    if (draft.expenseType === "single_amount") {
      setStep("info");
    } else {
      if (liveStore.payers.length > 0) {
        setStep("payer");
      } else if (liveStore.items.length > 0) {
        setStep("items");
      } else {
        setStep("split");
      }
    }

    const intent = readDraftIntent();
    if (intent?.kind === "edit" && intent.expenseId === draft.id) {
      setIsEditing(true);
      setResumedEditExpenseId(intent.expenseId);
      setEditBase({ expenseId: intent.expenseId, versionNo: intent.expectedVersionNo });
    }
  }, [setBillType, setStep, setIsEditing, setResumedEditExpenseId, setEditBase]);

  const [resumedPendingSave, setResumedPendingSave] = useState(false);
  if (mounted && pendingSave && step === "type" && !resumedPendingSave) {
    setResumedPendingSave(true);
    handleResumeDraft();
  }

  const draftSummary = useMemo(() => {
    const isItemized = store.expense?.expenseType === "itemized";
    const named = store.expense?.title || null;
    return {
      // A draft that never got a name shows its contents, not the default placeholder.
      title: named,
      fallbackTitle: isItemized ? "Nova conta" : "Conta sem título",
      itemCount: store.items.length,
      totalCents: isItemized
        ? useDraftStore.getState().getGrandTotal()
        : store.totalAmountInput,
      isItemized,
    };
  }, [store.expense?.expenseType, store.expense?.title, store.items.length, store.totalAmountInput]);

  const handleBannerDiscardRequest = useCallback(() => {
    setDiscardDialogMode("banner-discard");
    setDiscardDialogOpen(true);
  }, [setDiscardDialogMode, setDiscardDialogOpen]);

  const handlePendingDiscardRequest = useCallback(() => {
    setDiscardDialogMode("pending-discard");
    setDiscardDialogOpen(true);
  }, [setDiscardDialogMode, setDiscardDialogOpen]);

  const handleDiscardConfirm = useCallback(() => {
    if (discardDialogMode === "pending-discard") {
      useDraftStore.getState().reset();
      clearDraftIntent();
      setDismissedThisMount(true);
      setStep("type");
      setDiscardDialogOpen(false);
      return;
    }
    if (selectCreatePending(useDraftStore.getState())) {
      toast.error(PENDING_CREATE_MESSAGE);
      setDiscardDialogOpen(false);
      return;
    }
    if (discardDialogMode === "type-switch") {
      clearDraftIntent();
      if (pendingType) {
        applyTypeSelect(pendingType);
        setPendingType(null);
      }
    } else if (discardDialogMode === "voice") {
      if (pendingVoice) {
        applyVoiceConfirm(pendingVoice.result, pendingVoice.resolvedParticipants);
        setPendingVoice(null);
      }
    } else if (discardDialogMode === "banner-discard") {
      useDraftStore.getState().reset();
      clearDraftIntent();
      setDismissedThisMount(true);
    }
    setDiscardDialogOpen(false);
  }, [discardDialogMode, pendingType, pendingVoice, applyTypeSelect, applyVoiceConfirm, setDismissedThisMount, setStep, setDiscardDialogOpen, setPendingType, setPendingVoice]);

  const handleDiscardKeep = useCallback(() => {
    setPendingType(null);
    setPendingVoice(null);
    setDiscardDialogOpen(false);
  }, [setPendingType, setPendingVoice, setDiscardDialogOpen]);

  return {
    handleResumeDraft,
    draftSummary,
    handleBannerDiscardRequest,
    handlePendingDiscardRequest,
    handleDiscardConfirm,
    handleDiscardKeep,
  };
}

export type WizardResumeDiscard = ReturnType<typeof useWizardResumeDiscard>;
