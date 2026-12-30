"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { expenseGroupId, restoreExpense } from "@/expenses/application/save-expense";
import { createWriteSlot, newRestoreIntent, type RestoreIntent } from "@/ledger/application/write-intent";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export function useRestoreExpense(expenseId: string) {
  const [restoring, setRestoring] = useState(false);
  const [restoreSlot] = useState(() => createWriteSlot<RestoreIntent>());

  async function restore() {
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

  return { restoring, restore };
}
