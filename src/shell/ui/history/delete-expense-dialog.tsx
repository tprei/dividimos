"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { deleteExpense, expenseGroupId } from "@/expenses/application/save-expense";
import { createWriteSlot, newDeleteIntent, type DeleteIntent } from "@/ledger/application/write-intent";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";

export function DeleteExpenseDialog({ expenseId, onClose }: { expenseId: string | null; onClose: () => void }) {
  const [deleteSlot] = useState(() => createWriteSlot<DeleteIntent>());
  const [deleting, setDeleting] = useState(false);

  async function confirm() {
    if (!expenseId) return;
    setDeleting(true);
    try {
      await deleteSlot.run(
        `delete:${expenseId}`,
        async () => newDeleteIntent({ groupId: await expenseGroupId(expenseId), expenseId }),
        deleteExpense,
      );
      onClose();
      haptics.error();
    } catch (error) {
      toast.error(requestErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog
      open={expenseId !== null}
      dismissable={!deleting}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Excluir conta?</DialogTitle>
          <DialogDescription>A conta sai dos saldos. Você pode restaurá-la pelo histórico.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose
            render={<Button variant="outline" />}
            disabled={deleting}
          >
            Cancelar
          </DialogClose>
          <Button
            variant="destructive"
            onClick={confirm}
            pending={deleting}
            pendingLabel="Excluindo…"
          >
            Excluir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
