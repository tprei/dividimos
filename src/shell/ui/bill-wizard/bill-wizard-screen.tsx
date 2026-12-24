"use client";

import { EditExpenseSkeleton, NewExpenseSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { ItemizedBillScreen } from "./itemized-bill-screen";
import { SingleBillScreen } from "./single-bill-screen";
import { TypeBillScreen } from "./type-bill-screen";
import type { BillWizard } from "./use-bill-wizard";

export function BillWizardScreen({ wizard }: { wizard: BillWizard }) {
  const { modes, data, flow, selection, group } = wizard;
  const { me, editRead, editDetail } = data;

  if (!flow.mounted || !me) return modes.editExpenseId ? <EditExpenseSkeleton /> : <NewExpenseSkeleton />;

  // Editing an expense we could not read would silently present an empty
  // wizard as though the user were creating a new bill.
  if (modes.editExpenseId && editDetail === null && editRead.status === "error") {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <SyncErrorState
          message={requestErrorMessage(new RequestError(editRead.code))}
          onRetry={selection.retryEdit}
        />
      </div>
    );
  }

  if (modes.editExpenseId && !flow.isEditing && editRead.status === "loading") return <EditExpenseSkeleton />;

  if (!group.isTypeStep && flow.billType === "itemized") {
    return <ItemizedBillScreen wizard={wizard} me={me} />;
  }

  if (group.isSingleFlow) {
    return <SingleBillScreen wizard={wizard} me={me} />;
  }

  return <TypeBillScreen wizard={wizard} />;
}
