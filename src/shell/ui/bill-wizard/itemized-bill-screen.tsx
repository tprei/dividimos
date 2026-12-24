"use client";

import { ItemizedForm, type ItemizedSectionKey } from "@/expenses/ui/wizard/itemized-form";
import { useDraftStore } from "@/expenses/application/draft-store";
import { wizardDialogs } from "./wizard-dialogs";
import type { BillWizard } from "./use-bill-wizard";
import type { Step } from "@/expenses/domain/wizard-modes";
import type { Me } from "@/people/domain/person";

function itemizedSectionFor(step: Step): ItemizedSectionKey {
  if (step === "items") return "items";
  if (step === "split" || step === "participants") return "split";
  if (step === "payer" || step === "summary") return "payment";
  return "account";
}

export function ItemizedBillScreen({ wizard, me }: { wizard: BillWizard; me: Me }) {
  const { data, flow, selection, group, conflict, submit, resume } = wizard;
  const { store, pendingSave } = data;
  const { leaveDialog, discardDialog } = wizardDialogs(wizard);

  return (
    <>
      <ItemizedForm
        key={`${store.expense?.id}:${selection.effectiveBaseVersionNo ?? ""}`}
        me={me}
        groups={group.groupSnapshots}
        selectedGroupId={selection.selectedGroupId}
        createGroupEnabled={flow.createGroupEnabled}
        createGroupName={flow.createGroupName}
        hasContactPicker={flow.hasContactPicker}
        onSelectGroup={selection.handleSelectGroup}
        onToggleCreateGroup={flow.setCreateGroupEnabled}
        onCreateGroupName={flow.setCreateGroupName}
        onAddParticipant={(profile) => useDraftStore.getState().addParticipant(profile)}
        onRemoveParticipant={(id) => useDraftStore.getState().removeParticipant(id)}
        onAddGuest={(name, phone) => useDraftStore.getState().addGuest(name, phone)}
        onRemoveGuest={(id) => useDraftStore.getState().removeGuest(id)}
        onPickContacts={selection.handlePickContacts}
        onSubmit={submit.submitItemized}
        onBack={submit.requestClose}
        isEditing={flow.isEditing}
        submitting={submit.submitting}
        pendingSave={pendingSave}
        onDiscardRequest={resume.handlePendingDiscardRequest}
        initialSection={itemizedSectionFor(flow.step)}
        conflictPanel={conflict.conflictPanel}
        conflictBlocked={conflict.conflictBlockedReason !== null}
      />
      {leaveDialog}
      {discardDialog}
    </>
  );
}
