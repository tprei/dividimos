"use client";

import { useShallow } from "zustand/react/shallow";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useMe } from "@/people/ui/use-me";
import type { WizardModes } from "@/expenses/domain/wizard-modes";

export function useWizardData(modes: WizardModes) {
  const editRead = useAppStore((s) =>
    modes.editExpenseId ? (s.reads[expenseReadKey(modes.editExpenseId)] ?? IDLE_READ) : IDLE_READ,
  );
  const me = useMe();
  const pendingSave = useDraftStore(selectCreatePending);

  const store = useDraftStore(
    useShallow((s) => ({
      expense: s.expense,
      totalAmountInput: s.totalAmountInput,
      participants: s.participants,
      guests: s.guests,
      items: s.items,
      payers: s.payers,
      splits: s.splits,
      billSplits: s.billSplits,
      occurredOn: s.occurredOn,
      receiptAccessKey: s.receiptAccessKey,
      groupPick: s.groupPick,
    })),
  );

  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore(useShallow((s) => s.groupOrder));
  const blockedUsers = useAppStore((s) => s.blockedUsers);
  const groupsPending = useAppStore((s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading");
  const editDetail = useAppStore((s) =>
    modes.editExpenseId ? s.expenseDetails[modes.editExpenseId] ?? null : null,
  );
  const editUnusable = useAppStore(
    (s) => modes.editExpenseId !== null && selectRecordedExpenseDetail(s, modes.editExpenseId) === null,
  );

  return { editRead, editUnusable, me, pendingSave, store, groups, groupOrder, groupsPending, blockedUsers, editDetail };
}

export type WizardData = ReturnType<typeof useWizardData>;
