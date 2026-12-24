"use client";

import type { useRouter } from "next/navigation";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { useWizardData } from "./use-wizard-data";
import { useWizardFlowState } from "./use-wizard-flow-state";
import { useWizardSelection } from "./use-wizard-selection";
import { useWizardGroupContext } from "./use-wizard-group-context";
import { useWizardTypeScan } from "./use-wizard-type-scan";
import { useWizardVoice } from "./use-wizard-voice";
import { useWizardResumeDiscard } from "./use-wizard-resume-discard";
import { useWizardConflict } from "./use-wizard-conflict";
import { useWizardSubmitClose } from "./use-wizard-submit-close";

interface UseBillWizardInput {
  router: ReturnType<typeof useRouter>;
  modes: WizardModes;
}

export function useBillWizard({ router, modes }: UseBillWizardInput) {
  const data = useWizardData(modes);
  const flow = useWizardFlowState(data.me);
  const selection = useWizardSelection({ modes, me: data.me, store: data.store, flow });
  const group = useWizardGroupContext({
    modes,
    me: data.me,
    store: data.store,
    groups: data.groups,
    groupOrder: data.groupOrder,
    blockedUsers: data.blockedUsers,
    flow,
    selection,
  });
  const typeScan = useWizardTypeScan({ me: data.me, flow, selection, scanGroup: group.scanGroup });
  const voice = useWizardVoice({ me: data.me, selectedGroupId: selection.selectedGroupId, flow });
  const resume = useWizardResumeDiscard({
    store: data.store,
    pendingSave: data.pendingSave,
    flow,
    applyTypeSelect: typeScan.applyTypeSelect,
    applyVoiceConfirm: voice.applyVoiceConfirm,
  });
  const conflict = useWizardConflict({
    conflict: flow.conflict,
    activeEditId: selection.activeEditId,
    effectiveBaseVersionNo: selection.effectiveBaseVersionNo,
    setConflict: flow.setConflict,
    setEditBase: flow.setEditBase,
  });
  const submit = useWizardSubmitClose({
    router,
    modes,
    me: data.me,
    store: data.store,
    flow,
    selection,
    conflict,
    group,
  });

  return { router, modes, data, flow, selection, group, typeScan, voice, resume, conflict, submit };
}

export type BillWizard = ReturnType<typeof useBillWizard>;
