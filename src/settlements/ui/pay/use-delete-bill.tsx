"use client";

import { useEffect, useRef, useState, type JSX } from "react";
import toast from "react-hot-toast";
import { deleteExpense } from "@/expenses/application/save-expense";
import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { shortNamesIn } from "@/groups/domain/event-names";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { createWriteSlot, newDeleteIntent, type DeleteIntent } from "@/ledger/application/write-intent";
import { useMe } from "@/people/ui/use-me";
import { billDeletion, type BillDeletion } from "@/settlements/domain/bill-deletion";
import { agreedCorrections, MAX_CORRECTED_PAYMENTS, paymentChanges } from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";
import { DeleteBillDialog } from "@/settlements/ui/pay/delete-bill-dialog";
import { refundLinesOf } from "@/settlements/ui/pay/guest-refund-copy";
import { useUndoBillPayments } from "@/settlements/ui/pay/use-undo-bill-payments";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

/** The shared message for this refusal talks about an edit. */
const BILL_CHANGED_MESSAGE = "Essa conta mudou agora. Confira antes de excluir.";

export interface BillToDelete {
  id: string;
  groupId: string;
  title: string;
}

/** Asks before deleting a bill, with its payments undone in the same dialog first. Render `deleteBillDialog` once. */
export function useDeleteBill(): {
  askToDelete: (bill: BillToDelete) => void;
  deleteBillDialog: JSX.Element | null;
} {
  const me = useMe();
  const [bill, setBill] = useState<BillToDelete | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The bill leaves the group before the server answers, so the dialog keeps what it showed when the deletion began.
  const [deleting, setDeleting] = useState<BillDeletion | null>(null);
  const [deleteSlot] = useState(() => createWriteSlot<DeleteIntent>());
  const askedId = useRef<string | null>(null);
  const sentKey = useRef<{ billId: string; key: string } | null>(null);
  const snapshot = useAppStore((state) => (bill ? state.groups[bill.groupId] : undefined));
  const groupRead = useAppStore((state) => (bill ? selectMoneyRead(state, bill.groupId) : "loading"));
  const { refreshing, refresh } = useRefreshGroups();
  const { undo, forgetSettled, withUndos, refusalAmong } = useUndoBillPayments({
    onUndone: (expenseId) => {
      if (askedId.current !== expenseId) toast.success("Pagamento desfeito");
    },
    onRefused: (expenseId, message) => {
      if (askedId.current !== expenseId) toast.error(message);
    },
  });

  useEffect(
    () => () => {
      askedId.current = null;
    },
    [],
  );

  const askToDelete = (next: BillToDelete) => {
    askedId.current = next.id;
    forgetSettled();
    setBill(next);
    setError(null);
    setDeleting(null);
    setOpen(true);
  };

  const close = () => {
    askedId.current = null;
    setOpen(false);
  };

  if (!bill || !me) return { askToDelete, deleteBillDialog: null };

  const deletion = deleting ?? billDeletion(snapshot, bill.id, me.id);
  const payments = withUndos(deletion?.payments ?? [], bill.id);
  const names = shortNamesIn(snapshot, me.id);
  const nameOf = (personId: string) => names.get(personId) ?? personOf(snapshot, personId).name;

  const deleteBill = async () => {
    if (!snapshot || !deletion) return;
    setDeleting(deletion);
    setError(null);
    const corrections = agreedCorrections(
      deletion.refunds,
      me.id,
      { expenseId: bill.id, shares: new Map() },
      {
        shown: deletion.debtsAfter,
        on: (money) => billDeletion({ ...snapshot, ...money }, bill.id, me.id)?.debtsAfter ?? [],
      },
    );
    // A bill that is already gone was deleted by a request whose answer was lost, so this tap asks about that one.
    const gone = snapshot.expenseVersions !== undefined && snapshot.expenseVersions[bill.id] === undefined;
    const key =
      gone && sentKey.current?.billId === bill.id ? sentKey.current.key : `delete:${bill.id}:${corrections.shown}`;
    sentKey.current = { billId: bill.id, key };
    try {
      await deleteSlot.run(
        key,
        () => newDeleteIntent({ groupId: bill.groupId, expenseId: bill.id, corrections }),
        deleteExpense,
      );
      haptics.success();
      toast.success("Conta excluída");
      close();
    } catch (cause) {
      const code = cause instanceof RequestError ? cause.code : null;
      const message = code === "stale_version" ? BILL_CHANGED_MESSAGE : requestErrorMessage(cause);
      haptics.error();
      let nobodyOwedNow = false;
      // The dialog follows the group, so it shows the new numbers by the time it asks again.
      if (code === "refund_changed" || code === "stale_version") await loadGroup(bill.groupId).catch(() => undefined);
      if (code === "refund_changed" && deletion.refunds.length > 0) {
        const now = billDeletion(useAppStore.getState().groups[bill.groupId], bill.id, me.id);
        nobodyOwedNow = now?.refunds.length === 0 && now.payments.every(({ state }) => state !== "counted");
      }
      setDeleting(null);
      if (askedId.current === bill.id && !nobodyOwedNow) {
        setError(message);
        return;
      }
      if (askedId.current === bill.id) close();
      toast.error(message);
    }
  };

  let read = groupRead;
  if (deleting) read = "ready";
  else if (read === "ready" && deletion === null) read = "loading";

  return {
    askToDelete,
    deleteBillDialog: (
      <DeleteBillDialog
        open={open}
        title={bill.title}
        viewerId={me.id}
        nameOf={nameOf}
        read={read}
        retrying={refreshing}
        onRetry={() => {
          setError(null);
          refresh([bill.groupId]);
        }}
        block={deletion?.block ?? null}
        payments={payments}
        refunds={refundLinesOf(deletion?.refunds ?? [], nameOf)}
        tooMany={paymentChanges(deletion?.refunds ?? []).length > MAX_CORRECTED_PAYMENTS}
        debtsAfter={deletion?.debtsAfter ?? []}
        deleting={deleting !== null}
        error={error ?? refusalAmong(deletion?.payments ?? [])}
        onUndo={(paymentId) => {
          const payment = payments.find(({ id }) => id === paymentId);
          if (!payment) return;
          setError(null);
          void undo(bill.groupId, payment);
        }}
        onCancel={close}
        onDelete={() => void deleteBill()}
      />
    ),
  };
}
