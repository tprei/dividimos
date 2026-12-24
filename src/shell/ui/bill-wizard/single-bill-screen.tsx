"use client";

import { SingleAmountForm } from "@/expenses/ui/wizard/single-amount-form";
import { wizardDialogs } from "./wizard-dialogs";
import type { BillWizard } from "./use-bill-wizard";
import type { Me } from "@/people/domain/person";

export function SingleBillScreen({ wizard, me }: { wizard: BillWizard; me: Me }) {
  const { data, flow, selection, group, conflict, submit, resume } = wizard;
  const { store, pendingSave } = data;
  const { leaveDialog, discardDialog } = wizardDialogs(wizard);

  return (
    <>
      <SingleAmountForm
        key={`${store.expense?.id}:${selection.effectiveBaseVersionNo ?? ""}`}
        me={me}
        groups={group.groupSnapshots}
        initialGroupId={selection.selectedGroupId}
        isDmMode={flow.isDmMode}
        isEditing={flow.isEditing}
        hasContactPicker={flow.hasContactPicker}
        onPickContacts={selection.handlePickContacts}
        onBack={submit.requestClose}
        submit={submit.submit}
        submitting={submit.submitting}
        pendingSave={pendingSave}
        onDiscardRequest={resume.handlePendingDiscardRequest}
        conflictPanel={conflict.conflictPanel}
        submitBlockedReason={conflict.conflictBlockedReason}
      />
      {leaveDialog}
      {discardDialog}
    </>
  );
}
