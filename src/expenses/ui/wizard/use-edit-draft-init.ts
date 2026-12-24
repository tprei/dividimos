"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { WizardInitInput } from "./use-wizard-init";

export function useEditDraftInit({
  modes,
  me,
  editAttempt,
  onSetIsEditing,
  onSetBillType,
  onSetStep,
  onSetEditBase,
}: Pick<WizardInitInput, "modes" | "me" | "editAttempt" | "onSetIsEditing" | "onSetBillType" | "onSetStep" | "onSetEditBase">) {
  const editLoadedForRef = useRef<string | null>(null);

  // Edit mode: consume ?edit=<id> from the store's cached expense detail.
  useEffect(() => {
    const editId = modes.editExpenseId;
    if (!editId) {
      editLoadedForRef.current = null;
      return;
    }
    if (!me || editLoadedForRef.current === editId || selectCreatePending(useDraftStore.getState())) return;

    const hydrate = (detail: ExpenseDetail) => {
      editLoadedForRef.current = editId;
      const snapshot = useAppStore.getState().groups[detail.expense.groupId];
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      draftStore.hydrateFromDetail(detail, snapshot?.members ?? []);

      const hydrated = useDraftStore.getState();
      // Pin the last recorded version: the write path checks against it. The shown
      // version can be older when the newest recorded version is invalid.
      writeDraftIntent({
        kind: "edit",
        expenseId: editId,
        expectedVersionNo: detail.expense.lastRecordedVersionNo,
        draftKey: hydrated.draftKey,
      });
      onSetEditBase({ expenseId: editId, versionNo: detail.expense.lastRecordedVersionNo });
      onSetIsEditing(true);
      onSetBillType(hydrated.expense?.expenseType ?? "single_amount");

      if (hydrated.expense?.expenseType === "single_amount") {
        onSetStep("info");
      } else if (hydrated.payers.length > 0) {
        onSetStep("payer");
      } else if (hydrated.items.length > 0) {
        onSetStep("items");
      } else {
        onSetStep("participants");
      }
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
    return () => { active = false; };
  }, [modes.editExpenseId, me, editAttempt, onSetIsEditing, onSetBillType, onSetStep, onSetEditBase]);
}
