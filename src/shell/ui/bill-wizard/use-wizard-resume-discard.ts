"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import {
  clearDraftIntent,
  readEditIntent,
} from "@/expenses/infrastructure/draft-intent-storage";
import type { ExpenseDraft } from "@/expenses/domain/expense-draft";
import type { Step } from "@/expenses/domain/wizard-modes";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardTypeScan } from "./use-wizard-type-scan";
import type { WizardVoice } from "./use-wizard-voice";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardResumeDiscardInput {
  store: WizardData["store"];
  pendingSave: WizardData["pendingSave"];
  flow: Pick<WizardFlow, "mounted" | "step" | "dialog" | "dispatch">;
  applyTypeSelect: WizardTypeScan["applyTypeSelect"];
  applyVoiceConfirm: WizardVoice["applyVoiceConfirm"];
}

function stepToResume({ expense, payers, items }: Pick<ExpenseDraft, "expense" | "payers" | "items">): Step {
  if (expense?.expenseType === "single_amount") return "info";
  if (payers.length > 0) return "payer";
  return items.length > 0 ? "items" : "split";
}

export function useWizardResumeDiscard({
  store,
  pendingSave,
  flow,
  applyTypeSelect,
  applyVoiceConfirm,
}: UseWizardResumeDiscardInput) {
  const { mounted, step, dialog, dispatch } = flow;

  const handleResumeDraft = useCallback(() => {
    const liveStore = useDraftStore.getState();
    const draft = liveStore.expense;
    if (!draft) return;

    dispatch({ type: "open-bill", billType: draft.expenseType, step: stepToResume(liveStore) });
    const intent = readEditIntent(draft.id);
    if (intent !== null) {
      dispatch({
        type: "resume-edit",
        base: { expenseId: intent.expenseId, versionNo: intent.expectedVersionNo },
      });
    }
  }, [dispatch]);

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

  const handleBannerDiscardRequest = () =>
    dispatch({ type: "ask", dialog: { kind: "discard", reason: "banner-discard" } });
  const handlePendingDiscardRequest = () =>
    dispatch({ type: "ask", dialog: { kind: "discard", reason: "pending-discard" } });
  const handleDiscardKeep = () => dispatch({ type: "close-dialog" });

  function discardDraft() {
    useDraftStore.getState().reset();
    clearDraftIntent();
    dispatch({ type: "discard-draft" });
  }

  function handleDiscardConfirm() {
    if (dialog?.kind !== "discard") return;
    if (dialog.reason === "pending-discard") {
      discardDraft();
      return;
    }
    if (selectCreatePending(useDraftStore.getState())) {
      toast.error(PENDING_CREATE_MESSAGE);
      dispatch({ type: "close-dialog" });
      return;
    }
    if (dialog.reason === "banner-discard") {
      discardDraft();
      return;
    }
    dispatch({ type: "close-dialog" });
    if (dialog.reason === "type-switch" || dialog.reason === "saved-edit") {
      useDraftStore.getState().reset();
      clearDraftIntent();
      applyTypeSelect(dialog.billType);
    } else {
      applyVoiceConfirm(dialog.result, dialog.people);
    }
  }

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
