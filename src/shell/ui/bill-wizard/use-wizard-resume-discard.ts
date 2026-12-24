"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen, screenAt } from "@/expenses/domain/bill-progress";
import { clearDraftIntent, isSavedEdit, readEditIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardVoice } from "./use-wizard-voice";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardResumeDiscardInput {
  me: WizardData["me"];
  store: WizardData["store"];
  pendingSave: WizardData["pendingSave"];
  flow: Pick<WizardFlow, "mounted" | "step" | "dialog" | "dispatch">;
  applyVoiceConfirm: WizardVoice["applyVoiceConfirm"];
}

export function useWizardResumeDiscard({
  me,
  store,
  pendingSave,
  flow,
  applyVoiceConfirm,
}: UseWizardResumeDiscardInput) {
  const { mounted, step, dialog, dispatch } = flow;

  const handleResumeDraft = useCallback(() => {
    const draft = useDraftStore.getState();
    if (!draft.expense || !me) return;

    const intent = readEditIntent(draft.expense.id);
    dispatch({ type: "open-bill", ...(intent ? screenAt("check", draft) : nextScreen(draft, me.id)) });
    if (intent !== null) {
      dispatch({
        type: "resume-edit",
        base: { expenseId: intent.expenseId, versionNo: intent.expectedVersionNo },
      });
    }
  }, [me, dispatch]);

  const [resumedPendingSave, setResumedPendingSave] = useState(false);
  if (mounted && me && pendingSave && step === "what" && !resumedPendingSave) {
    setResumedPendingSave(true);
    handleResumeDraft();
  }

  const draftSummary = useMemo(() => {
    const isItemized = store.expense?.expenseType === "itemized";
    return {
      title: store.expense?.title || null,
      itemCount: store.items.length,
      totalCents: isItemized
        ? useDraftStore.getState().getGrandTotal()
        : store.totalAmountInput,
    };
  }, [store.expense?.expenseType, store.expense?.title, store.items.length, store.totalAmountInput]);

  const handleBannerDiscardRequest = () => dispatch({
    type: "ask",
    dialog: isSavedEdit(useDraftStore.getState().expense)
      ? { kind: "discard", reason: "saved-edit", start: () => dispatch({ type: "discard-draft" }) }
      : { kind: "discard", reason: "banner-discard" },
  });
  const handlePendingDiscardRequest = () =>
    dispatch({ type: "ask", dialog: { kind: "discard", reason: "pending-discard" } });
  function handleDiscardKeep() {
    dispatch({ type: "close-dialog" });
    if (dialog?.kind === "discard" && dialog.reason === "saved-edit") dialog.keep?.();
  }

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
    if (dialog.reason === "type-switch") useDraftStore.getState().setExpenseType("single_amount");
    else if (dialog.reason === "new-bill") dialog.start();
    else if (dialog.reason === "voice") applyVoiceConfirm(dialog.result, dialog.people);
    else {
      useDraftStore.getState().reset();
      clearDraftIntent();
      dialog.start();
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
