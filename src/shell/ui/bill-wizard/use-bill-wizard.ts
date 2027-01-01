"use client";

import type { useRouter } from "next/navigation";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { useWizardData } from "./use-wizard-data";
import { useWizardFlow } from "./use-wizard-flow";
import { useWizardSelection } from "./use-wizard-selection";
import { useWizardGroupContext } from "./use-wizard-group-context";
import { useAwaitedGuests } from "./use-awaited-guests";
import { useClaimedGuestPlace } from "./use-claimed-guest-place";
import { useDropMissingGroup } from "./use-drop-missing-group";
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
  const selection = useWizardSelection({ router, modes, me, flow });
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
  useClaimedGuestPlace({ flow, pendingSave, guests: store.guests, billGroup: group.billGroup });
  const awaitedGuests = useAwaitedGuests({ me, pendingSave, dispatch: flow.dispatch });
  const what = useWizardWhat({ modes, me, store, flow });
  const { leaveReceipt } = group.assignmentRoomEntry;
  const scan = useWizardScan({ me, flow, startGroup: group.startGroup, leaveReceipt });
  const voice = useWizardVoice({ me, startGroup: group.startGroup, flow });
  const resume = useWizardResumeDiscard({ me, store, pendingSave, flow, resumeDraft: selection.resumeDraft });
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

  return { router, modes, data, flow, selection, group, awaitedGuests, what, scan, voice, resume, conflict, submit };
}

export type BillWizard = ReturnType<typeof useBillWizard>;
