"use client";

import { useCallback } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { hasOnlyFirstAnswer, nextScreen } from "@/expenses/domain/bill-progress";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { startBillFromVoice } from "@/expenses/ui/voice/start-bill-from-voice";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import { refuseWhileSavePending } from "@/expenses/ui/wizard/pending-create";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";
import { askBeforeReplacingEdit } from "./saved-edit-question";

interface UseWizardVoiceInput {
  me: WizardData["me"];
  startGroup: WizardGroupContext["startGroup"];
  flow: Pick<WizardFlow, "ownsDraft" | "dispatch">;
}

export function useWizardVoice({ me, startGroup, flow }: UseWizardVoiceInput) {
  const { ownsDraft, dispatch } = flow;
  const groupId = startGroup?.group.id;

  const applyVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      startBillFromVoice(result, resolvedParticipants, { me, groupId });
      dispatch({ type: "open-bill", ...nextScreen(useDraftStore.getState(), me.id) });
    },
    [me, groupId, dispatch],
  );

  const handleVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me || refuseWhileSavePending()) return;
      const liveStore = useDraftStore.getState();
      const apply = () => applyVoiceConfirm(result, resolvedParticipants);
      if (!ownsDraft && askBeforeReplacingEdit(dispatch, apply)) return;
      const replacesOnlyTyping = ownsDraft && hasOnlyFirstAnswer(liveStore, me.id);
      if (hasMeaningfulDraft(liveStore, me.id) && !replacesOnlyTyping) {
        dispatch({ type: "ask", dialog: { kind: "discard", reason: "voice", onDiscard: apply } });
        return;
      }
      apply();
    },
    [me, ownsDraft, applyVoiceConfirm, dispatch],
  );

  return { handleVoiceConfirm };
}

export type WizardVoice = ReturnType<typeof useWizardVoice>;
