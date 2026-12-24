"use client";

import { useCallback, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import { ExpenseConflictPanel } from "@/expenses/ui/wizard/expense-conflict-panel";
import {
  readDraftIntent,
  writeDraftIntent,
} from "@/expenses/infrastructure/draft-intent-storage";
import { NO_CONFLICT, conflictPanelStatus } from "./expense-conflict";
import type { WizardFlow } from "./use-wizard-flow";

interface UseWizardConflictInput {
  conflict: WizardFlow["conflict"];
  activeEditId: string | null;
  effectiveBaseVersionNo: number | null;
  dispatch: WizardFlow["dispatch"];
}

export function useWizardConflict({
  conflict,
  activeEditId,
  effectiveBaseVersionNo,
  dispatch,
}: UseWizardConflictInput) {
  const conflictAttempt = useRef(0);

  useEffect(() => {
    conflictAttempt.current += 1;
  }, [activeEditId]);

  const handleStaleVersion = useCallback(async () => {
    const editId = activeEditId;
    if (!editId) return;
    const attempt = ++conflictAttempt.current;
    const staleVersionNo = effectiveBaseVersionNo;
    dispatch({ type: "conflict", conflict: { status: "loading", expenseId: editId } });
    try {
      await loadExpense(editId);
    } catch (e) {
      if (attempt !== conflictAttempt.current) return;
      toast.error(requestErrorMessage(e));
      dispatch({ type: "conflict", conflict: { status: "error", expenseId: editId } });
      return;
    }
    if (attempt !== conflictAttempt.current) return;
    if (!selectRecordedExpenseDetail(useAppStore.getState(), editId)) {
      dispatch({ type: "conflict", conflict: { status: "error", expenseId: editId } });
      return;
    }
    dispatch({ type: "conflict", conflict: { status: "ready", expenseId: editId, staleVersionNo } });
  }, [activeEditId, effectiveBaseVersionNo, dispatch]);

  const scopedConflict =
    conflict.status !== "none" && conflict.expenseId === activeEditId ? conflict : NO_CONFLICT;

  const conflictDetail = useAppStore((s) =>
    activeEditId ? s.expenseDetails[activeEditId] ?? null : null,
  );
  const conflictRead = useAppStore((s) =>
    activeEditId ? (s.reads[expenseReadKey(activeEditId)] ?? IDLE_READ) : IDLE_READ,
  );
  const conflictVersionNo = conflictDetail?.expense.lastRecordedVersionNo ?? null;
  const latestConflictDetail =
    scopedConflict.status === "ready" &&
    conflictDetail !== null &&
    conflictVersionNo !== null &&
    (scopedConflict.staleVersionNo === null || conflictVersionNo > scopedConflict.staleVersionNo)
      ? conflictDetail
      : null;

  const handleAcceptConflict = useCallback(() => {
    const editId = activeEditId;
    if (!editId || !latestConflictDetail) return;
    const candidate = latestConflictDetail;
    if (candidate.expense.id !== editId) return;
    const versionNo = candidate.expense.lastRecordedVersionNo;
    const snapshot = useAppStore.getState().groups[candidate.expense.groupId];
    useDraftStore.getState().hydrateFromDetail(candidate, snapshot?.members ?? []);
    dispatch({ type: "accept-latest-version", base: { expenseId: editId, versionNo } });
    const intent = readDraftIntent();
    if (intent?.kind === "edit" && intent.expenseId === editId) {
      writeDraftIntent({
        kind: "edit",
        expenseId: editId,
        expectedVersionNo: versionNo,
        draftKey: useDraftStore.getState().draftKey,
      });
    }
    toast.success("Conta atualizada.");
  }, [activeEditId, latestConflictDetail, dispatch]);

  const conflictPanel = scopedConflict.status !== "none" ? (
    <div className="px-4 pt-4">
      <ExpenseConflictPanel
        status={conflictPanelStatus(scopedConflict, latestConflictDetail, conflictRead)}
        detail={latestConflictDetail}
        onRetry={handleStaleVersion}
        onAccept={handleAcceptConflict}
      />
    </div>
  ) : null;
  const conflictBlockedReason =
    scopedConflict.status !== "none"
      ? "Tem uma versão mais recente desta conta."
      : null;

  return {
    handleStaleVersion,
    scopedConflict,
    conflictDetail,
    conflictRead,
    conflictVersionNo,
    latestConflictDetail,
    handleAcceptConflict,
    conflictPanel,
    conflictBlockedReason,
  };
}

export type WizardConflict = ReturnType<typeof useWizardConflict>;
