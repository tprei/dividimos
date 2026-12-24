"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useKeyStore } from "@/keys/application/keys-store";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useRetry } from "@/shared/ui/use-retry";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";

export function useExpenseLoad(expenseId: string) {
  const [unavailableId, setUnavailableId] = useState<string | null>(null);

  const accessPending = useAppStore((state) => {
    const read = state.reads[expenseReadKey(expenseId)];
    return state.expenseDetails[expenseId] === undefined && read?.status === "error" && read.code === "group_locked";
  });
  const openedEpochs = useKeyStore((state) => state.openedEpochs);
  const openedAtLoad = useRef(openedEpochs);

  const load = useCallback(() => {
    openedAtLoad.current = useKeyStore.getState().openedEpochs;
    const markAvailable = () => setUnavailableId((current) => (current === expenseId ? null : current));
    return loadExpense(expenseId).then(markAvailable, (error: unknown) => {
      if (
        error instanceof RequestError &&
        (error.code === "expense_not_found" || error.code === "not_a_member")
      ) {
        // Authoritative absence, not a failed read.
        setUnavailableId(expenseId);
        return;
      }
      // Anything else is recorded as a failed read; only warn when there is
      // already something on screen to keep.
      if (useAppStore.getState().expenseDetails[expenseId] !== undefined) {
        toast.error(requestErrorMessage(error));
      }
    });
  }, [expenseId]);

  const { retrying, retryFailure, retry } = useRetry(load);

  useEffect(() => {
    void load();
  }, [load]);

  // The bill opens by itself once a group key arrives.
  useEffect(() => {
    if (accessPending && openedAtLoad.current !== openedEpochs) void load();
  }, [accessPending, load, openedEpochs]);

  return { unavailable: unavailableId === expenseId, accessPending, retrying, retryFailure, retry };
}
