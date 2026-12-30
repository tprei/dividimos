"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect } from "react";
import { UNTITLED_BILL } from "@/expenses/domain/draft-content";
import { DraftResumeBanner } from "@/expenses/ui/wizard/draft-resume-banner";
import { NewExpenseStepSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { ReplaceDraftDialog } from "@/expenses/ui/wizard/replace-draft-dialog";
import { StartBill } from "@/expenses/ui/wizard/start-bill";
import { RoomCompany } from "@/rooms/ui/open/room-company";
import { forgetSharedImage } from "@/shared/device/shared-image";
import { useSharedImage } from "@/shared/device/use-shared-image";
import { todayIsoDate } from "@/shared/kernel/dates";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";
import type { Me } from "@/people/domain/person";
import type { BillWizard } from "./use-bill-wizard";
import { useRoomCompany } from "./use-room-company";

const loadTypeStep = () => import("@/expenses/ui/wizard/type-step").then((m) => ({ default: m.TypeStep }));

const TypeStep = dynamic(
  loadTypeStep,
  {
    ssr: false,
    loading: NewExpenseStepSkeleton,
  },
);

function startAtTop(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: "start" });
  node?.querySelector<HTMLElement>("[data-question]")?.focus({ preventScroll: true });
}

/** The first question, with the draft left from another visit and the ways to fill a bill at once. */
export function StartScreen({ wizard, me }: { wizard: BillWizard; me: Me }) {
  const { router, modes, data, flow, selection, group, what, scan, voice, resume, submit } = wizard;
  const { scanning, dispatch } = flow;
  const { startGroup } = group;
  const handleScanningChange = useCallback(
    (next: boolean) => dispatch({ type: "set-scanning", scanning: next }),
    [dispatch],
  );
  const replacing = flow.dialog?.kind === "replace" ? flow.dialog.draft : null;
  const room = group.assignmentRoomEntry;
  const { company, shareLabel, shareReceipt } = useRoomCompany({
    meId: me.id,
    groupsPending: data.groupsPending,
    group,
    flow,
    onLeave: () => router.push(submit.closeHref),
  });
  const { asksRoomGroupFirst } = group;
  useEffect(() => {
    if (asksRoomGroupFirst) void loadTypeStep();
  }, [asksRoomGroupFirst]);
  const shared = useSharedImage(modes.readsSharedImage);
  const sharedImage = shared.status === "open" ? shared : undefined;
  const backToSharedImage = useLeaveScreen("/app");

  function leaveScanner() {
    room.leaveReceipt();
    dispatch({ type: "scan-left" });
  }

  /** The bill has what it needs from the image, so the device does not keep it. */
  function doneWithSharedImage() {
    if (sharedImage !== undefined) void forgetSharedImage();
  }

  const question = company && (
    <div ref={startAtTop}>
      <RoomCompany {...company} />
    </div>
  );
  if (asksRoomGroupFirst) return question;
  if (shared.status === "opening") return <NewExpenseStepSkeleton />;

  return (
    <>
      {question}
      <div className="space-y-3" hidden={company !== null}>
        {what.hasLeftover && !scanning && (
          <DraftResumeBanner
            title={resume.draftSummary.title}
            itemCount={resume.draftSummary.itemCount}
            totalCents={resume.draftSummary.totalCents}
            onContinue={selection.resumeDraft}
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
          opensScanner={(modes.scansOnEntry || modes.startsRoom || sharedImage !== undefined) && !flow.scanOpened}
          onScannerOpened={() => dispatch({ type: "scan-opened" })}
          onScannerLeft={leaveScanner}
          sharedImage={sharedImage}
          onSharedImageLeft={backToSharedImage}
          onReviewSubmit={(result, occurredOn) => {
            doneWithSharedImage();
            scan.handleReviewSubmit(result, occurredOn);
          }}
          onScanShare={(result, occurredOn) => {
            doneWithSharedImage();
            shareReceipt(result, occurredOn);
          }}
          scanShareLabel={shareLabel}
          scanSharePending={room.pending}
          scanShareError={room.error}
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
          draftTitle={replacing?.title ?? UNTITLED_BILL}
          itemCount={replacing?.itemCount ?? 0}
          totalCents={replacing?.totalCents ?? 0}
          onReplace={scan.handleReplaceDraft}
          onKeep={scan.handleKeepDraft}
          onRemember={(choice) => flow.updateConfirmations({ scanDraftChoice: choice })}
        />
      </div>
    </>
  );
}
