"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useExpenseLoad } from "@/expenses/ui/detail/use-expense-load";
import { loadGroup } from "@/groups/application/load-group";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { loadMissingGroupKey } from "@/keys/application/load-missing-group-key";
import { BillPayment } from "@/settlements/ui/pay/bill-payment";
import { BillPaymentSkeleton } from "@/settlements/ui/pay/bill-payment-block";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useRetry } from "@/shared/ui/use-retry";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";

interface RoomPaymentProps {
  expenseId: string;
  groupId: string;
  versionNo: number;
}

function PaymentError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div className="flex min-h-12 items-center justify-center">
      <MoneyReadState variant="inline" status="error" onRetry={onRetry} retrying={retrying} />
    </div>
  );
}

export function RoomPayment(props: RoomPaymentProps) {
  const { groupId } = props;
  const [groupKey, setGroupKey] = useState<"loading" | "ready" | "failed">("loading");
  const loadKey = useCallback(
    () =>
      loadMissingGroupKey(groupId).then(
        () => setGroupKey("ready"),
        () => setGroupKey("failed"),
      ),
    [groupId],
  );
  const { retrying, retry } = useRetry(loadKey);
  useEffect(() => {
    void loadKey();
  }, [loadKey]);
  if (groupKey === "loading") return <BillPaymentSkeleton />;
  if (groupKey === "failed") return <PaymentError onRetry={() => retry(null)} retrying={retrying} />;
  return <OpenedRoomPayment {...props} />;
}

function OpenedRoomPayment({ expenseId, groupId, versionNo }: RoomPaymentProps) {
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
  return <PaymentError onRetry={() => retry(failure)} retrying={retrying} />;
}
