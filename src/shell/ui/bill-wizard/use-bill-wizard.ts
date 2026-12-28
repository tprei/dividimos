"use client";

import type { useRouter } from "next/navigation";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { useWizardData } from "./use-wizard-data";
import { useWizardFlow } from "./use-wizard-flow";
import { useWizardSelection } from "./use-wizard-selection";
import { useWizardGroupContext } from "./use-wizard-group-context";
import { useClaimedGuestPlace } from "./use-claimed-guest-place";
import { useDropMissingGroup } from "./use-drop-missing-group";
import { useEditOverDraft } from "./use-edit-over-draft";
import { useWizardScan } from "./use-wizard-scan";
import { useWizardVoice } from "./use-wizard-voice";
import { useWizardWhat } from "./use-wizard-what";
import { useWizardResumeDiscard } from "./use-wizard-resume-discard";
import { useWizardConflict } from "./use-wizard-conflict";
import { useWizardSubmitClose } from "./use-wizard-submit-close";

interface UseBillWizardInput {
  router: ReturnType<typeof useRouter>;
  modes: WizardModes;
}

export function useBillWizard({ router, modes }: UseBillWizardInput) {
  const data = useWizardData(modes);
  const { me, store, pendingSave } = data;
  const flow = useWizardFlow(me);
  const selection = useWizardSelection({ modes, me, flow });
  useDropMissingGroup({ flow, pendingSave, expense: store.expense, groups: data.groups });
  const group = useWizardGroupContext({
    modes,
    me,
    store,
    groups: data.groups,
    groupOrder: data.groupOrder,
    groupsPending: data.groupsPending,
    blockedUsers: data.blockedUsers,
    flow,
  });
  useClaimedGuestPlace({ flow, pendingSave, store, billGroup: group.billGroup });
  const what = useWizardWhat({ modes, me, store, flow });
  const { leaveReceipt } = group.assignmentRoomEntry;
  const scan = useWizardScan({ me, flow, startGroup: group.startGroup, leaveReceipt });
  const voice = useWizardVoice({ me, startGroup: group.startGroup, flow });
  const resume = useWizardResumeDiscard({
    me,
    store,
    pendingSave,
    flow,
    applyVoiceConfirm: voice.applyVoiceConfirm,
  });
  useEditOverDraft({
    router,
    editExpenseId: modes.editExpenseId,
    me,
    pendingSave,
    editOpened: selection.effectiveBaseVersionNo !== null,
    dispatch: flow.dispatch,
    onOpenRecorded: selection.retryEdit,
    onResumeDraft: resume.handleResumeDraft,
  });
  const conflict = useWizardConflict({
    conflict: flow.conflict,
    activeEditId: selection.activeEditId,
    effectiveBaseVersionNo: selection.effectiveBaseVersionNo,
    dispatch: flow.dispatch,
  });
  const submit = useWizardSubmitClose({
    router,
    modes,
    me,
    store,
    pendingSave,
    flow,
    selection,
    conflict,
    group,
  });

  return { router, modes, data, flow, selection, group, what, scan, voice, resume, conflict, submit };
}

export type BillWizard = ReturnType<typeof useBillWizard>;
