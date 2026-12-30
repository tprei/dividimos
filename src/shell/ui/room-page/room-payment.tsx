"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useExpenseLoad } from "@/expenses/ui/detail/use-expense-load";
import { loadGroup } from "@/groups/application/load-group";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { loadMissingGroupKey } from "@/keys/application/load-missing-group-key";
import { watchGroupKey } from "@/keys/application/watch-group-key";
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

type GroupKeyRead = { status: "loading" | "ready" } | { status: "failed"; message: string; openedEpochs: number };

function PaymentError({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <div className="flex min-h-12 items-center justify-center">
      <MoneyReadState variant="inline" status="error" message={message} onRetry={onRetry} retrying={retrying} />
    </div>
  );
}

export function RoomPayment(props: RoomPaymentProps) {
  const { groupId } = props;
  const [groupKey, setGroupKey] = useState<GroupKeyRead>({ status: "loading" });
  const openedEpochs = useKeyStore((state) => state.openedEpochs);
  const loadKey = useCallback(
    () =>
      loadMissingGroupKey(groupId).then(
        () => setGroupKey({ status: "ready" }),
        (error: unknown) =>
          setGroupKey({
            status: "failed",
            message: requestErrorMessage(error),
            openedEpochs: useKeyStore.getState().openedEpochs,
          }),
      ),
    [groupId],
  );
  const { retrying, retry } = useRetry(loadKey);
  useEffect(() => {
    void loadKey();
  }, [loadKey]);
  const failed = groupKey.status === "failed";
  useEffect(() => (failed ? watchGroupKey(groupId) : undefined), [failed, groupId]);
  const keyOpened = groupKey.status === "failed" && groupKey.openedEpochs !== openedEpochs;
  useEffect(() => {
    if (keyOpened) void loadKey();
  }, [keyOpened, loadKey]);
  if (groupKey.status === "loading") return <BillPaymentSkeleton />;
  if (groupKey.status === "failed") {
    return <PaymentError message={groupKey.message} onRetry={() => retry(null)} retrying={retrying} />;
  }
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
  const retryRead = (failure: string) => {
    if (accessPending) void requestGroupKeys();
    retry(failure);
  };
  if (loaded) return <BillPayment expenseId={expenseId} completedVersionNo={versionNo} />;
  if (unavailable) return null;
  const failure = read.status === "error" ? requestErrorMessage(new RequestError(read.code)) : retryFailure;
  if (failure === null) return <BillPaymentSkeleton />;
  return <PaymentError message={failure} onRetry={() => retryRead(failure)} retrying={retrying} />;
}
