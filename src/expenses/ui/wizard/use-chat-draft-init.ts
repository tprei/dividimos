"use client";

import { useEffect, useRef } from "react";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen } from "@/expenses/domain/bill-progress";
import { useAppStore } from "@/store/app-store";
import { acceptedMember, isAcceptedMember, otherAcceptedMembers } from "@/groups/domain/membership";
import type { Me, Person } from "@/people/domain/person";
import type { WizardInitInput } from "./use-wizard-init";

function resolveChatDraftUsers(groupId: string, me: Me, participantIds: readonly string[]): Person[] | null {
  const snapshot = useAppStore.getState().groups[groupId];
  if (!isAcceptedMember(snapshot?.members, me.id)) return null;

  const users = participantIds.flatMap((userId): Person[] => {
    if (userId === me.id) return [me];
    const member = acceptedMember(snapshot?.members, userId);
    return member ? [member.user] : [];
  });
  return users.length === participantIds.length ? users : null;
}

function divideAsInChat(userIds: string[], totalCents: number, shareCents: number[] = []): void {
  const { splitBillByFixed, splitBillEqually } = useDraftStore.getState();
  const parts = userIds
    .map((userId, index) => ({ userId, amountCents: shareCents[index] }))
    .filter(({ amountCents }) => amountCents > 0);
  const addsUp = shareCents.reduce((sum, cents) => sum + cents, 0) === totalCents;
  if (!addsUp) splitBillEqually(userIds);
  else if (parts.length === 1) splitBillEqually([parts[0].userId]);
  else splitBillByFixed(parts);
}

export function useChatDraftInit({
  modes,
  me,
  onSetIsDmMode,
  onOpen,
  onStartNew,
}: Pick<WizardInitInput, "modes" | "me" | "onSetIsDmMode" | "onOpen" | "onStartNew">) {
  const draftEditLoadedRef = useRef(false);

  // Chat draft edit mode: consume ?groupId=<id>&title=<text>&amount=<cents>.
  useEffect(() => {
    if (!modes.chatDraft || !me || draftEditLoadedRef.current || selectCreatePending(useDraftStore.getState())) return;
    draftEditLoadedRef.current = true;

    const chatDraft = modes.chatDraft;
    const { actors } = chatDraft;
    const users = actors ? resolveChatDraftUsers(chatDraft.groupId, me, actors.participantIds) : null;
    if (actors && !users) return;
    onStartNew(() => {
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      onSetIsDmMode(false);
      draftStore.createExpense(chatDraft.title, chatDraft.expenseType, undefined, chatDraft.groupId);
      draftStore.updateExpense({ totalAmountInput: chatDraft.amountCents });

      if (actors && users) {
        for (const user of users) {
          if (user.id !== me.id) draftStore.addParticipant(user);
        }
        if (chatDraft.expenseType === "single_amount") {
          // The chat message already named who splits and who paid, so the
          // draft opens with those actors applied.
          divideAsInChat(
            users.map((user) => user.id),
            chatDraft.amountCents,
            actors.shareCents,
          );
          draftStore.setPayerFull(actors.payerId);
        }
      } else {
        // No actor set in the URL: the draft opens with the group's accepted
        // members, the same as any other new bill for that group.
        const snapshot = useAppStore.getState().groups[chatDraft.groupId];
        for (const member of otherAcceptedMembers(snapshot?.members, me.id)) {
          draftStore.addParticipant(member.user);
        }
      }

      onOpen(nextScreen(useDraftStore.getState(), me.id));
    });
  }, [modes.chatDraft, me, onSetIsDmMode, onOpen, onStartNew]);
}
