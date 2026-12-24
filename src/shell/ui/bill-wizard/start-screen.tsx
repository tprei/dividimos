"use client";

import dynamic from "next/dynamic";
import { useCallback } from "react";
import { UNTITLED_BILL } from "@/expenses/domain/draft-content";
import { DraftResumeBanner } from "@/expenses/ui/wizard/draft-resume-banner";
import { NewExpenseStepSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { ReplaceDraftDialog } from "@/expenses/ui/wizard/replace-draft-dialog";
import { StartBill } from "@/expenses/ui/wizard/start-bill";
import { todayIsoDate } from "@/shared/kernel/dates";
import type { Me } from "@/people/domain/person";
import type { BillWizard } from "./use-bill-wizard";

const TypeStep = dynamic(
  () => import("@/expenses/ui/wizard/type-step").then((m) => ({ default: m.TypeStep })),
  {
    ssr: false,
    loading: NewExpenseStepSkeleton,
  },
);

/** The first question, with the draft left from another visit and the ways to fill a bill at once. */
export function StartScreen({ wizard, me }: { wizard: BillWizard; me: Me }) {
  const { modes, data, flow, group, what, scan, voice, resume } = wizard;
  const { scanning, dispatch } = flow;
  const { startGroup } = group;
  const handleScanningChange = useCallback(
    (next: boolean) => dispatch({ type: "set-scanning", scanning: next }),
    [dispatch],
  );
  const replacing = flow.dialog?.kind === "replace" ? flow.dialog.draft : null;

  return (
    <div className="space-y-3">
      {what.hasLeftover && !scanning && (
        <DraftResumeBanner
          title={resume.draftSummary.title}
          itemCount={resume.draftSummary.itemCount}
          totalCents={resume.draftSummary.totalCents}
          onContinue={resume.handleResumeDraft}
          onDiscardRequest={data.pendingSave ? undefined : resume.handleBannerDiscardRequest}
        />
      )}
      <TypeStep
        accountId={me.id}
        people={group.voicePeopleList}
        me={me}
        voiceInGroup={startGroup !== null}
        occurredOn={flow.ownsDraft ? what.answer.occurredOn : todayIsoDate()}
        reviewClearSignal={flow.reviewClearSignal}
        opensScanner={modes.scansOnEntry && !flow.scanOpened}
        onScannerOpened={() => dispatch({ type: "scan-opened" })}
        onReviewSubmit={scan.handleReviewSubmit}
        onScanShare={group.assignmentRoomEntry.shareReceipt}
        scanSharePending={group.assignmentRoomEntry.pending}
        scanShareError={group.assignmentRoomEntry.error}
        scanInGroup={startGroup !== null}
        scanInConversation={startGroup?.group.kind === "dm"}
        onVoiceConfirm={voice.handleVoiceConfirm}
        onScanningChange={handleScanningChange}
        onTypeItems={() => what.switchType("itemized")}
      >
        {(shortcuts) => (
          <StartBill
            answer={what.answer}
            onChange={what.change}
            itemized={flow.ownsDraft && data.store.expense?.expenseType === "itemized"}
            onSwitchType={what.switchType}
            onDone={what.finish}
            {...shortcuts}
          />
        )}
      </TypeStep>
      <ReplaceDraftDialog
        open={flow.dialogOpen && replacing !== null}
        draftTitle={replacing?.draftTitle ?? UNTITLED_BILL}
        itemCount={replacing?.itemCount ?? 0}
        totalCents={replacing?.totalCents ?? 0}
        onReplace={scan.handleReplaceDraft}
        onKeep={scan.handleKeepDraft}
        onRemember={(choice) => flow.updateConfirmations({ scanDraftChoice: choice })}
      />
    </div>
  );
}
