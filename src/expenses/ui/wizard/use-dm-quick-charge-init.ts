"use client";

import { useEffect, useRef } from "react";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen } from "@/expenses/domain/bill-progress";
import { useAppStore } from "@/store/app-store";
import { memberOf } from "@/groups/domain/membership";
import type { WizardInitInput } from "./use-wizard-init";

export function useDmQuickChargeInit({
  modes,
  me,
  onSetIsDmMode,
  onOpen,
  onStartNew,
}: Pick<WizardInitInput, "modes" | "me" | "onSetIsDmMode" | "onOpen" | "onStartNew">) {
  const dmLoadedRef = useRef(false);

  // DM quick-charge mode: consume ?dm=<userId>&groupId=<id>&type=<expenseType>.
  useEffect(() => {
    if (!modes.dm || !me || dmLoadedRef.current || selectCreatePending(useDraftStore.getState())) return;
    dmLoadedRef.current = true;

    const { groupId, userId, type } = modes.dm;
    const snapshot = useAppStore.getState().groups[groupId];
    const counterpartyMember = memberOf(snapshot?.members, userId);
    if (!counterpartyMember) return;

    const counterparty = counterpartyMember.user;
    onStartNew(() => {
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      onSetIsDmMode(true);

      if (type === "single_amount") {
        draftStore.createExpenseFromDm(groupId, counterparty);
      } else {
        draftStore.createExpense("", "itemized", undefined, groupId);
        draftStore.addParticipant(counterparty);
      }
      onOpen(nextScreen(useDraftStore.getState(), me.id));
    });
  }, [modes.dm, me, onSetIsDmMode, onOpen, onStartNew]);
}
