"use client";

import { useEffect, useRef } from "react";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useExpenseLoad } from "@/expenses/ui/detail/use-expense-load";
import { loadGroup } from "@/groups/application/load-group";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { BillPayment } from "@/settlements/ui/pay/bill-payment";
import { BillPaymentSkeleton } from "@/settlements/ui/pay/bill-payment-block";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";

export function RoomPayment({
  expenseId,
  groupId,
  versionNo,
}: {
  expenseId: string;
  groupId: string;
  versionNo: number;
}) {
  useEffect(() => {
    loadGroup(groupId).catch(() => undefined);
  }, [groupId, versionNo]);
  // The first read of the bill belongs to useExpenseLoad; only a newer version asks again.
  const readVersionNo = useRef(versionNo);
  useEffect(() => {
    if (readVersionNo.current === versionNo) return;
    readVersionNo.current = versionNo;
    loadExpense(expenseId).catch(() => undefined);
  }, [expenseId, versionNo]);
  const loaded = useAppStore((state) => state.expenseDetails[expenseId] !== undefined);
  const read = useAppStore((state) => state.reads[expenseReadKey(expenseId)] ?? IDLE_READ);
  const { unavailable, accessPending, retrying, retryFailure, retry } = useExpenseLoad(expenseId);
  if (loaded) return <BillPayment expenseId={expenseId} completedVersionNo={versionNo} />;
  if (unavailable || accessPending) return null;
  const failure = read.status === "error" ? requestErrorMessage(new RequestError(read.code)) : retryFailure;
  if (failure === null) return <BillPaymentSkeleton />;
  return (
    <div className="flex min-h-12 items-center justify-center">
      <MoneyReadState variant="inline" status="error" onRetry={() => retry(failure)} retrying={retrying} />
    </div>
  );
}
