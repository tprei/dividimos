"use client";

import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";
import { ParticipantsDialog } from "@/expenses/ui/wizard/participants-dialog";
import { NewExpenseStepSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { ReplaceDraftDialog } from "@/expenses/ui/wizard/replace-draft-dialog";
import { DraftResumeBanner } from "@/expenses/ui/wizard/draft-resume-banner";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { wizardDialogs } from "./wizard-dialogs";
import type { BillWizard } from "./use-bill-wizard";

const TypeStep = dynamic(
  () => import("@/expenses/ui/wizard/type-step").then((m) => ({ default: m.TypeStep })),
  {
    ssr: false,
    loading: NewExpenseStepSkeleton,
  },
);

export function TypeBillScreen({ wizard }: { wizard: BillWizard }) {
  const { data, flow, selection, group, typeScan, voice, resume, submit } = wizard;
  const { me, store } = data;
  const { leaveDialog, discardDialog } = wizardDialogs(wizard);

  return (
    <div className="mx-auto max-w-lg pb-[max(1.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
      {!flow.reviewingScan && (
        <ScreenHeader title="Nova conta" action={
          <Button variant="ghost" size="icon" aria-label="Fechar" onClick={submit.requestClose}>
            <X className="size-5" />
          </Button>
        } />
      )}
      {leaveDialog}

      {group.isTypeStep && flow.mounted && me && store.expense && hasMeaningfulDraft(store, me.id) && !flow.dismissedThisMount && !flow.reviewingScan && (
        <div className="mt-3 px-4">
          <DraftResumeBanner
            title={resume.draftSummary.title}
            itemCount={resume.draftSummary.itemCount}
            totalCents={resume.draftSummary.totalCents}
            onContinue={resume.handleResumeDraft}
            onDiscardRequest={data.pendingSave ? undefined : resume.handleBannerDiscardRequest}
          />
        </div>
      )}

      <div className={flow.reviewingScan ? "px-4" : "px-4 pt-3"}>
        <TypeStep
          accountId={me?.id ?? null}
          people={group.voicePeopleList}
          me={me}
          voiceInGroup={group.selectedGroup !== null}
          participants={group.scanParticipants}
          occurredOn={store.occurredOn ?? todayIsoDate()}
          reviewClearSignal={flow.reviewClearSignal}
          onTypeSelect={typeScan.handleTypeSelect}
          onReviewSubmit={typeScan.handleReviewSubmit}
          onScanShare={group.assignmentRoomEntry.shareReceipt}
          scanSharePending={group.assignmentRoomEntry.pending}
          scanShareError={group.assignmentRoomEntry.error}
          scanInGroup={group.scanRoomGroupId !== null}
          scanInConversation={group.scanRoomInConversation}
          onVoiceConfirm={voice.handleVoiceConfirm}
          onReviewingChange={group.handleReviewingChange}
          onManageParticipants={() => group.setScanParticipantsOpen(true)}
        />
      </div>
      {me && (
        <ParticipantsDialog
          open={group.scanParticipantsOpen}
          onOpenChange={group.setScanParticipantsOpen}
          description={
            flow.reviewingScan
              ? "Quem entra na divisão manual."
              : "Quem divide esta conta."
          }
          participants={{
            me,
            participants: flow.reviewingScan && selection.scanDraftContext ? selection.scanDraftContext.participants : store.participants,
            guests: flow.reviewingScan && selection.scanDraftContext ? selection.scanDraftContext.guests : store.guests,
            selectedGroupId: flow.reviewingScan && selection.scanDraftContext ? selection.scanDraftContext.groupId : selection.selectedGroupId,
            groups: group.groupSnapshots,
            createGroup: { enabled: flow.createGroupEnabled, name: flow.createGroupName },
            onToggleCreateGroup: flow.setCreateGroupEnabled,
            onCreateGroupName: flow.setCreateGroupName,
            onSelectGroup: selection.onScanSelectGroup,
            onAddParticipant: selection.onScanAddParticipant,
            onRemoveParticipant: selection.onScanRemoveParticipant,
            onAddGuest: selection.onScanAddGuest,
            onRemoveGuest: selection.onScanRemoveGuest,
            hasContactPicker: flow.hasContactPicker,
            onPickContacts: selection.handlePickContacts,
          }}
        />
      )}
      <ReplaceDraftDialog
        open={flow.replaceDialogOpen}
        draftTitle={flow.preConfirmSnapshot?.draftTitle ?? "Nova conta"}
        itemCount={flow.preConfirmSnapshot?.itemCount ?? 0}
        totalCents={flow.preConfirmSnapshot?.totalCents ?? 0}
        onReplace={typeScan.handleReplaceDraft}
        onKeep={typeScan.handleKeepDraft}
        onRemember={(choice) => flow.updateConfirmations({ scanDraftChoice: choice })}
      />
      {discardDialog}
    </div>
  );
}
