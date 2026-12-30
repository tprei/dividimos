"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { screenAt } from "@/expenses/domain/bill-progress";
import { holdsUnsavedWork } from "@/expenses/domain/unsaved-work";
import { useAppStore } from "@/store/app-store";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { WizardInitInput } from "./use-wizard-init";

export function useEditDraftInit({
  modes,
  me,
  editAttempt,
  resumedEditExpenseId,
  onStartEditing,
  onOpen,
  onEditOverDraft,
}: Pick<
  WizardInitInput,
  "modes" | "me" | "editAttempt" | "resumedEditExpenseId" | "onStartEditing" | "onOpen" | "onEditOverDraft"
>) {
  const editLoadedForRef = useRef<string | null>(null);
  const askedForRef = useRef<string | null>(null);
  const pendingSave = useDraftStore(selectCreatePending);
  const askOverDraft = useEffectEvent(onEditOverDraft);

  // Edit mode: consume ?edit=<id> from the store's cached expense detail.
  useEffect(() => {
    const editId = modes.editExpenseId;
    if (!editId) {
      editLoadedForRef.current = null;
      askedForRef.current = null;
      return;
    }
    if (!me || editLoadedForRef.current === editId || resumedEditExpenseId === editId || pendingSave) return;
    if (holdsUnsavedWork(useDraftStore.getState(), me.id)) {
      if (askedForRef.current !== editId) {
        askedForRef.current = editId;
        askOverDraft(editId);
      }
      return;
    }

    const hydrate = (detail: ExpenseDetail) => {
      editLoadedForRef.current = editId;
      const snapshot = useAppStore.getState().groups[detail.expense.groupId];
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      draftStore.hydrateFromDetail(detail, snapshot?.members ?? []);

      onStartEditing();
      onOpen(screenAt("check", useDraftStore.getState()));
    };

    // List reads update health without its detail; trust a detail only when health names the same version.
    const trustedDetail = () => selectRecordedExpenseDetail(useAppStore.getState(), editId);
    const cached = trustedDetail();
    if (cached) {
      hydrate(cached);
      return;
    }

    let active = true;
    void loadExpense(editId)
      .then(() => {
        if (!active) return;
        const detail = trustedDetail();
        if (detail) hydrate(detail);
      })
      .catch((e) => {
        if (!active) return;
        toast.error(requestErrorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [modes.editExpenseId, me, editAttempt, resumedEditExpenseId, pendingSave, onStartEditing, onOpen]);
}
