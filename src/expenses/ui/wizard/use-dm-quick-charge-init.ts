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
}: Pick<WizardInitInput, "modes" | "me" | "onSetIsDmMode" | "onOpen">) {
  const dmLoadedRef = useRef(false);

  // DM quick-charge mode: consume ?dm=<userId>&groupId=<id>&type=<expenseType>.
  useEffect(() => {
    if (!modes.dm || !me || dmLoadedRef.current || selectCreatePending(useDraftStore.getState())) return;
    dmLoadedRef.current = true;

    const snapshot = useAppStore.getState().groups[modes.dm.groupId];
    const counterpartyMember = memberOf(snapshot?.members, modes.dm?.userId);
    if (!counterpartyMember) return;

    const counterparty = counterpartyMember.user;
    const draftStore = useDraftStore.getState();
    draftStore.setCurrentUser(me);
    onSetIsDmMode(true);

    if (modes.dm.type === "single_amount") {
      draftStore.createExpenseFromDm(modes.dm.groupId, counterparty);
    } else {
      draftStore.createExpense("", "itemized", undefined, modes.dm.groupId);
      draftStore.addParticipant(counterparty);
    }
    onOpen(nextScreen(useDraftStore.getState(), me.id));
  }, [modes.dm, me, onSetIsDmMode, onOpen]);
}
