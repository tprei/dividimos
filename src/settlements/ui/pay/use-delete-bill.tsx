"use client";

import { useEffect, useRef, useState, type JSX } from "react";
import toast from "react-hot-toast";
import { deleteExpense } from "@/expenses/application/save-expense";
import { selectMoneyRead } from "@/groups/application/money-read";
import { shortNamesIn } from "@/groups/domain/event-names";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { createWriteSlot, newDeleteIntent, type DeleteIntent } from "@/ledger/application/write-intent";
import { useMe } from "@/people/ui/use-me";
import { createGuestCorrections } from "@/settlements/application/correct-guest-payment";
import { billDeletion, type BillDeletion } from "@/settlements/domain/bill-deletion";
import { personOf } from "@/settlements/domain/settlement-people";
import { DeleteBillDialog } from "@/settlements/ui/pay/delete-bill-dialog";
import { correctionErrorMessage } from "@/settlements/ui/pay/guest-refund-copy";
import { useUndoBillPayments } from "@/settlements/ui/pay/use-undo-bill-payments";
import { haptics } from "@/shared/device/haptics";
import { useAppStore } from "@/store/app-store";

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
  const [corrections] = useState(createGuestCorrections);
  const askedId = useRef<string | null>(null);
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

  useEffect(() => () => {
    askedId.current = null;
  }, []);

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

  const deleteBill = async () => {
    setDeleting(deletion);
    setError(null);
    try {
      await corrections.run({ groupId: bill.groupId, receiverId: me.id, refunds: deletion?.refunds ?? [] });
      await deleteSlot.run(
        `delete:${bill.id}`,
        () => newDeleteIntent({ groupId: bill.groupId, expenseId: bill.id }),
        deleteExpense,
      );
      haptics.success();
      toast.success("Conta excluída");
      close();
    } catch (cause) {
      const message = correctionErrorMessage(cause, corrections.missingCents());
      haptics.error();
      setDeleting(null);
      if (askedId.current === bill.id) setError(message);
      else toast.error(message);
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
        nameOf={(personId) => names.get(personId) ?? personOf(snapshot, personId).name}
        read={read}
        retrying={refreshing}
        onRetry={() => {
          setError(null);
          refresh([bill.groupId]);
        }}
        block={deletion?.block ?? null}
        payments={payments}
        refunds={deletion?.refunds ?? []}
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
