"use client";

import { useEffect } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import type { WizardInitInput } from "./use-wizard-init";

export function useEntryGroupInit({
  modes,
  me,
  step,
  onSetPendingGroupId,
}: Pick<WizardInitInput, "modes" | "me" | "step" | "onSetPendingGroupId">) {
  useEffect(() => {
    const groupIdParam = modes.entryGroupId;
    if (!groupIdParam || modes.dm || step === "type" || !me) return;
    if (useDraftStore.getState().expense?.groupId) return;

    const snapshot = useAppStore.getState().groups[groupIdParam];
    if (!snapshot) return;

    onSetPendingGroupId(groupIdParam);
    const draftStore = useDraftStore.getState();
    draftStore.setGroupSelection(groupIdParam);
    const hasOthers = draftStore.participants.some((p) => p.id !== me.id);
    if (hasOthers) return;
    for (const member of otherAcceptedMembers(snapshot.members, me.id)) {
      draftStore.addParticipant(member.user);
    }
  }, [step, modes.entryGroupId, modes.dm, me, onSetPendingGroupId]);
}
