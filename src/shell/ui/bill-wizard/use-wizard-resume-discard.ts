"use client";

import { useState } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { draftSummary } from "@/expenses/domain/draft-content";
import { isSavedEdit } from "@/expenses/domain/expense-draft";
import { refuseWhileSavePending } from "@/expenses/ui/wizard/pending-create";
import { discardDraft } from "./saved-edit-question";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardSelection } from "./use-wizard-selection";

interface UseWizardResumeDiscardInput {
  me: WizardData["me"];
  store: WizardData["store"];
  pendingSave: WizardData["pendingSave"];
  flow: Pick<WizardFlow, "mounted" | "step" | "dialog" | "dispatch">;
  resumeDraft: WizardSelection["resumeDraft"];
}

export function useWizardResumeDiscard({ me, store, pendingSave, flow, resumeDraft }: UseWizardResumeDiscardInput) {
  const { mounted, step, dialog, dispatch } = flow;

  const [resumedPendingSave, setResumedPendingSave] = useState(false);
  if (mounted && me && pendingSave && step === "what" && !resumedPendingSave) {
    setResumedPendingSave(true);
    resumeDraft();
  }

  const handleBannerDiscardRequest = () =>
    dispatch({
      type: "ask",
      dialog: {
        kind: "discard",
        reason: isSavedEdit(useDraftStore.getState().expense) ? "saved-edit" : "banner-discard",
        onDiscard: () => discardDraft(dispatch),
      },
    });
  const handlePendingDiscardRequest = () =>
    dispatch({
      type: "ask",
      dialog: { kind: "discard", reason: "pending-discard", onDiscard: () => discardDraft(dispatch) },
    });
  function handleDiscardKeep() {
    dispatch({ type: "close-dialog" });
    if (dialog?.kind === "discard") dialog.onKeep?.();
  }

  function handleDiscardConfirm() {
    if (dialog?.kind !== "discard") return;
    dispatch({ type: "close-dialog" });
    if (dialog.reason !== "pending-discard" && refuseWhileSavePending()) return;
    dialog.onDiscard();
  }

  return {
    draftSummary: draftSummary(store),
    handleBannerDiscardRequest,
    handlePendingDiscardRequest,
    handleDiscardConfirm,
    handleDiscardKeep,
  };
}
