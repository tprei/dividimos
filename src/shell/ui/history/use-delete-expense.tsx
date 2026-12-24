"use client";

import { useState, type JSX } from "react";
import { deleteExpense, expenseGroupId } from "@/expenses/application/save-expense";
import { createWriteSlot, newDeleteIntent, type DeleteIntent } from "@/ledger/application/write-intent";
import { useConfirmation } from "@/shared/ui/use-confirmation";

export interface DeleteExpenseQuestion {
  askToDelete: (bill: { id: string; title: string }) => void;
  confirmation: JSX.Element | null;
}

export function useDeleteExpense(): DeleteExpenseQuestion {
  const [deleteSlot] = useState(() => createWriteSlot<DeleteIntent>());
  const { confirm, confirmation } = useConfirmation();

  return {
    askToDelete: ({ id, title }) => {
      void confirm({
        title: `Excluir “${title}”?`,
        description: "Ela sai dos saldos de todo mundo. Dá pra restaurar depois.",
        confirmLabel: "Excluir",
        pendingLabel: "Excluindo…",
        run: async () => {
          await deleteSlot.run(
            `delete:${id}`,
            async () => newDeleteIntent({ groupId: await expenseGroupId(id), expenseId: id }),
            deleteExpense,
          );
        },
      });
    },
    confirmation,
  };
}
