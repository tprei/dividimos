"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { takeBillToGroup } from "@/expenses/application/bill-company";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { hasOnlyFirstAnswer, nextScreen } from "@/expenses/domain/bill-progress";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";
import { PENDING_CREATE_MESSAGE } from "./pending-create";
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
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      draftStore.hydrateFromVoice(result, groupId);

      for (const rp of resolvedParticipants) {
        if (rp.type === "member") {
          draftStore.addParticipant({
            id: rp.userId,
            handle: rp.handle,
            name: rp.name,
            avatarUrl: rp.avatarUrl ?? null,
            isBot: false,
          });
        } else {
          draftStore.addGuest(rp.name);
        }
      }
      // A recording that names nobody is for everyone in the group it started from.
      if (groupId && resolvedParticipants.length === 0) takeBillToGroup(groupId, me);

      const draft = useDraftStore.getState();
      writeDraftIntent({ kind: "create", draftKey: draft.draftKey });
      dispatch({ type: "open-bill", ...nextScreen(draft, me.id) });
    },
    [me, groupId, dispatch],
  );

  const handleVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      const liveStore = useDraftStore.getState();
      if (selectCreatePending(liveStore)) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      if (!ownsDraft && askBeforeReplacingEdit(dispatch, () => applyVoiceConfirm(result, resolvedParticipants))) return;
      const replacesOnlyTyping = ownsDraft && hasOnlyFirstAnswer(liveStore, me.id);
      if (hasMeaningfulDraft(liveStore, me.id) && !replacesOnlyTyping) {
        dispatch({
          type: "ask",
          dialog: { kind: "discard", reason: "voice", result, people: resolvedParticipants },
        });
        return;
      }
      applyVoiceConfirm(result, resolvedParticipants);
    },
    [me, ownsDraft, applyVoiceConfirm, dispatch],
  );

  return { applyVoiceConfirm, handleVoiceConfirm };
}

export type WizardVoice = ReturnType<typeof useWizardVoice>;
