"use client";

import { useEffect, useRef } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { isSavedEdit } from "@/expenses/domain/expense-draft";
import { holdsUnsavedWork } from "@/expenses/domain/unsaved-work";
import { askBeforeReplacingEdit } from "./saved-edit-question";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseEditOverDraftInput {
  router: { replace: (url: string) => void };
  editExpenseId: string | null;
  me: WizardData["me"];
  pendingSave: WizardData["pendingSave"];
  editOpened: boolean;
  dispatch: WizardFlow["dispatch"];
  onOpenRecorded: () => void;
  onResumeDraft: () => void;
}

export function useEditOverDraft({
  router,
  editExpenseId,
  me,
  pendingSave,
  editOpened,
  dispatch,
  onOpenRecorded,
  onResumeDraft,
}: UseEditOverDraftInput) {
  const askedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (editExpenseId === null) {
      askedForRef.current = null;
      return;
    }
    if (!me || pendingSave || editOpened || askedForRef.current === editExpenseId) return;
    const draft = useDraftStore.getState();
    if (!holdsUnsavedWork(draft, me.id)) return;

    askedForRef.current = editExpenseId;
    const goBackToBill = () => router.replace(`/app/bill/${editExpenseId}`);
    if (isSavedEdit(draft.expense)) {
      const keep = draft.expense?.id === editExpenseId ? onResumeDraft : goBackToBill;
      askBeforeReplacingEdit(dispatch, onOpenRecorded, keep);
      return;
    }
    dispatch({
      type: "ask",
      dialog: { kind: "discard", reason: "banner-discard", start: onOpenRecorded, keep: goBackToBill },
    });
  }, [router, editExpenseId, me, pendingSave, editOpened, dispatch, onOpenRecorded, onResumeDraft]);
}
