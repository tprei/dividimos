"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow-state";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardVoiceInput {
  me: WizardData["me"];
  selectedGroupId: string | null;
  flow: Pick<
    WizardFlow,
    "setBillType" | "setStep" | "setPendingVoice" | "setDiscardDialogMode" | "setDiscardDialogOpen"
  >;
}

export function useWizardVoice({ me, selectedGroupId, flow }: UseWizardVoiceInput) {
  const { setBillType, setStep, setPendingVoice, setDiscardDialogMode, setDiscardDialogOpen } = flow;

  const applyVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      draftStore.hydrateFromVoice(result, selectedGroupId ?? undefined);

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

      writeDraftIntent({ kind: "create", draftKey: useDraftStore.getState().draftKey });
      setBillType(result.expenseType);
      setStep(result.expenseType === "itemized" ? "split" : "info");
    },
    [me, selectedGroupId, setBillType, setStep],
  );

  const handleVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      const liveStore = useDraftStore.getState();
      if (selectCreatePending(liveStore)) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      if (hasMeaningfulDraft(liveStore, me.id)) {
        setPendingVoice({ result, resolvedParticipants });
        setDiscardDialogMode("voice");
        setDiscardDialogOpen(true);
        return;
      }
      applyVoiceConfirm(result, resolvedParticipants);
    },
    [me, applyVoiceConfirm, setPendingVoice, setDiscardDialogMode, setDiscardDialogOpen],
  );

  return { applyVoiceConfirm, handleVoiceConfirm };
}

export type WizardVoice = ReturnType<typeof useWizardVoice>;
