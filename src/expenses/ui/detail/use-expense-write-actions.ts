"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { deleteExpense, expenseGroupId, restoreExpense } from "@/expenses/application/save-expense";
import {
  createWriteSlot,
  newDeleteIntent,
  newRestoreIntent,
  type DeleteIntent,
  type RestoreIntent,
} from "@/ledger/application/write-intent";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export interface ExpenseWriteActions {
  confirmOpen: boolean;
  setConfirmOpen: (open: boolean) => void;
  working: boolean;
  restoring: boolean;
  deleteAnchor: HTMLButtonElement | null;
  openDeleteConfirm: (anchor: HTMLButtonElement | null) => void;
  handleDelete: () => Promise<void>;
  handleRestore: () => Promise<void>;
}

export function useExpenseWriteActions(expenseId: string): ExpenseWriteActions {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [deleteAnchor, setDeleteAnchor] = useState<HTMLButtonElement | null>(null);
  const [deleteSlot] = useState(() => createWriteSlot<DeleteIntent>());
  const [restoreSlot] = useState(() => createWriteSlot<RestoreIntent>());

  function openDeleteConfirm(anchor: HTMLButtonElement | null) {
    setDeleteAnchor(anchor);
    setConfirmOpen(true);
  }

  async function handleDelete() {
    setWorking(true);
    try {
      await deleteSlot.run(
        `delete:${expenseId}`,
        async () => newDeleteIntent({ groupId: await expenseGroupId(expenseId), expenseId }),
        deleteExpense,
      );
      haptics.error();
      toast.success("Conta excluída");
      setConfirmOpen(false);
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
    } finally {
      setWorking(false);
    }
  }

  async function handleRestore() {
    setRestoring(true);
    try {
      await restoreSlot.run(
        `restore:${expenseId}`,
        async () => newRestoreIntent({ groupId: await expenseGroupId(expenseId), expenseId }),
        restoreExpense,
      );
      haptics.success();
      toast.success("Conta restaurada");
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
    } finally {
      setRestoring(false);
    }
  }

  return {
    confirmOpen,
    setConfirmOpen,
    working,
    restoring,
    deleteAnchor,
    openDeleteConfirm,
    handleDelete,
    handleRestore,
  };
}
