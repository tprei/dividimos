"use client";

import { useEffect, useRef } from "react";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { memberOf } from "@/groups/domain/membership";
import type { WizardInitInput } from "./use-wizard-init";

export function useDmQuickChargeInit({
  modes,
  me,
  onSetIsDmMode,
  onSetBillType,
  onSetStep,
}: Pick<WizardInitInput, "modes" | "me" | "onSetIsDmMode" | "onSetBillType" | "onSetStep">) {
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
      draftStore.updateExpense({ title: `Cobrança - ${counterpartyMember.user.name.split(" ")[0]}` });
      onSetBillType("single_amount");
      onSetStep("info");
    } else {
      draftStore.createExpense("", "itemized", undefined, modes.dm.groupId);
      draftStore.addParticipant(counterparty);
      onSetBillType("itemized");
      onSetStep("info");
    }
  }, [modes.dm, me, onSetIsDmMode, onSetBillType, onSetStep]);
}
