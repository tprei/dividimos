"use client";

import { useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen, screenAt } from "@/expenses/domain/bill-progress";
import { ExpenseDetailSkeleton } from "@/expenses/ui/detail/expense-detail-skeleton";
import { BillForm, type BillView } from "@/expenses/ui/wizard/bill-form";
import { EditExpenseSkeleton, NewExpenseSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { WizardFrame } from "@/expenses/ui/wizard/wizard-frame";
import type { Me } from "@/people/domain/person";
import { runBackHandlers } from "@/shared/device/back-handler";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { SavedBillScreen } from "./saved-bill-screen";
import { StartScreen } from "./start-screen";
import type { BillWizard } from "./use-bill-wizard";
import { WizardDialogs } from "./wizard-dialogs";

export function BillWizardScreen({ wizard }: { wizard: BillWizard }) {
  const { modes, data, flow, selection, group, submit, conflict } = wizard;
  const { me, editRead } = data;

  if (!flow.mounted || !me) return modes.editExpenseId ? <EditExpenseSkeleton /> : <NewExpenseSkeleton />;

  if (flow.saved) {
    return (
      <SavedBillScreen
        bill={flow.saved}
        isEditing={flow.isEditing}
        onStartAnother={() => flow.dispatch({ type: "start-over" })}
        onClose={submit.openSaved}
      />
    );
  }

  if (submit.openingRecorded) return <ExpenseDetailSkeleton />;

  // Editing an expense we could not read would silently present an empty
  // wizard as though the user were creating a new bill.
  if (modes.editExpenseId && !flow.formOpened) {
    const readWithoutBill = editRead.status === "ready" && data.editUnusable;
    const failed = editRead.status === "error" || readWithoutBill;
    return (
      <>
        {failed ? (
          <WizardFrame header={{ title: "Editar conta", onClose: submit.requestClose }} question="error">
            <SyncErrorState
              message={requestErrorMessage(new RequestError(editRead.status === "error" ? editRead.code : "unknown"))}
              onRetry={selection.retryEdit}
            />
          </WizardFrame>
        ) : (
          <EditExpenseSkeleton />
        )}
        <WizardDialogs wizard={wizard} />
      </>
    );
  }

  const hasQuestionBehind = flow.step !== "what" && flow.trail.length > 0 && !flow.findingPerson;
  const header = {
    title: flow.isEditing ? "Editar conta" : "Nova conta",
    onBack: hasQuestionBehind ? runBackHandlers : undefined,
    backDisabled: submit.submitting || data.pendingSave,
    onClose: submit.requestClose,
  };
  return (
    <>
      <WizardFrame
        header={flow.scanning || group.asksRoomGroupFirst ? null : header}
        question={flow.findingPerson ? "person" : flow.step}
      >
        {conflict.conflictPanel && <div className="pb-3">{conflict.conflictPanel}</div>}
        {flow.step === "what" && <StartScreen wizard={wizard} me={me} />}
        {flow.formOpened && <OpenedBill wizard={wizard} me={me} />}
      </WizardFrame>
      <WizardDialogs wizard={wizard} />
    </>
  );
}

function viewOf({ step, findingPerson }: Pick<BillWizard["flow"], "step" | "findingPerson">): BillView | null {
  if (findingPerson) return "person";
  return step === "what" ? null : step;
}

function OpenedBill({ wizard, me }: { wizard: BillWizard; me: Me }) {
  const { data, flow, selection, group, awaitedGuests, what, conflict, submit, resume } = wizard;
  const { dispatch } = flow;
  return (
    <BillForm
      key={`${data.store.expense?.id}:${selection.effectiveBaseVersionNo ?? ""}:${flow.divisionKey}`}
      me={me}
      view={viewOf(flow)}
      openLine={flow.openLine}
      onOpenLine={(line) => dispatch({ type: "open-line", line })}
      groups={group.groupSnapshots}
      groupsPending={data.groupsPending}
      billGroup={group.billGroup}
      isEditing={flow.isEditing}
      submitting={submit.submitting}
      pendingSave={data.pendingSave}
      blockedReason={conflict.conflictBlockedReason}
      awaitedGuests={awaitedGuests}
      hasContactPicker={flow.hasContactPicker}
      onPickContacts={selection.handlePickContacts}
      onGo={(step) => dispatch({ type: "go-to", ...screenAt(step, useDraftStore.getState()) })}
      onAnswered={() => dispatch({ type: "go-to", ...nextScreen(useDraftStore.getState(), me.id) })}
      onFindPerson={() => dispatch({ type: "find-person" })}
      onPersonFound={() => dispatch({ type: "person-found" })}
      onRestartDivision={() => dispatch({ type: "restart-division" })}
      onSwitchType={what.switchType}
      onDiscardRequest={resume.handlePendingDiscardRequest}
      onSave={submit.save}
    />
  );
}
