"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { useRouter } from "next/navigation";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { buildExpensePayload, withoutBystanders } from "@/expenses/domain/draft-to-expense";
import { planGroup, useWizardSubmit, type SavedBill } from "@/expenses/ui/wizard/use-wizard-submit";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { useGuestCorrection } from "@/settlements/ui/pay/use-guest-correction";
import { todayIsoDate } from "@/shared/kernel/dates";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardSelection } from "./use-wizard-selection";
import type { WizardGroupContext } from "./use-wizard-group-context";
import type { WizardConflict } from "./use-wizard-conflict";
import { settleSentEdit, type SettledEdit } from "./settle-sent-edit";

interface UseWizardSubmitCloseInput {
  router: ReturnType<typeof useRouter>;
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  pendingSave: WizardData["pendingSave"];
  flow: Pick<WizardFlow, "isDmMode" | "isEditing" | "scanning" | "saved" | "canGoBack" | "dispatch">;
  selection: Pick<WizardSelection, "activeEditId" | "effectiveBaseVersionNo">;
  conflict: Pick<WizardConflict, "handleStaleVersion">;
  group: Pick<WizardGroupContext, "defaultGroupName" | "asksRoomGroupFirst">;
}

export function useWizardSubmitClose({
  router,
  modes,
  me,
  store,
  pendingSave,
  flow,
  selection,
  conflict,
  group,
}: UseWizardSubmitCloseInput) {
  const { isDmMode, isEditing, scanning, saved, canGoBack, dispatch } = flow;
  const { activeEditId, effectiveBaseVersionNo } = selection;
  const { handleStaleVersion } = conflict;
  const { defaultGroupName, asksRoomGroupFirst } = group;

  const { submitting, openingRecorded, submit } = useWizardSubmit({
    router,
    editExpenseId: activeEditId,
    expectedVersionNo: effectiveBaseVersionNo,
    onStaleVersion: () => void onStaleSave(),
    onSaved: useCallback((bill: SavedBill) => dispatch({ type: "saved", bill }), [dispatch]),
  });

  const { ask: askToCorrect, correction } = useGuestCorrection();
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  // Counts the times the person left, so a check that started before one of them does nothing more.
  const departures = useRef(0);
  useEffect(
    () => () => {
      departures.current += 1;
    },
    [],
  );
  const busy = submitting || checking;
  /** Reads what became of an unanswered save, with the button busy. */
  async function checkSentEdit(): Promise<SettledEdit> {
    checkingRef.current = true;
    setChecking(true);
    const departed = departures.current;
    const settled = await settleSentEdit(router, () => departures.current !== departed);
    // The bill is opening, so the button stays busy.
    if (settled !== "leave") {
      checkingRef.current = false;
      setChecking(false);
    }
    return settled;
  }

  /** The server refused the save as late. The version that got there first may be this person's own unanswered one. */
  async function onStaleSave() {
    if (useDraftStore.getState().expense?.sentEdit === undefined) return handleStaleVersion();
    const settled = await checkSentEdit();
    if (settled === "continue") await save();
    else if (settled === "send" || settled === "superseded") await handleStaleVersion();
  }

  async function save() {
    if (!me || checkingRef.current) return;
    const send = (corrections?: AgreedCorrections) =>
      submit(() => planGroup({ meId: me.id, defaultGroupName }), corrections);
    const readBill = () => {
      const draft = useDraftStore.getState();
      const { id: expenseId, groupId, recordedVersionNo } = draft.expense ?? {};
      if (activeEditId === null || expenseId !== activeEditId || !groupId) return null;
      const built = buildExpensePayload(withoutBystanders(draft), draft.occurredOn ?? todayIsoDate());
      if (!built.ok) return null;
      return {
        groupId,
        expenseId,
        versionNo: recordedVersionNo ?? effectiveBaseVersionNo ?? undefined,
        ...built.value,
        save: send,
        onOtherVersion: () => void onStaleSave(),
      };
    };
    if (activeEditId !== null && useDraftStore.getState().expense?.sentEdit !== undefined) {
      const settled = await checkSentEdit();
      if (settled === "superseded") void handleStaleVersion();
      if (settled !== "send" && settled !== "continue") return;
    }
    if (!askToCorrect(readBill)) void send();
  }

  let closeHref = "/app";
  if (isDmMode && modes.dm) closeHref = `/app/conversations/${modes.dm.userId}`;
  else if (isEditing && activeEditId) closeHref = `/app/bill/${activeEditId}`;

  const leave = () => {
    departures.current += 1;
    router.push(closeHref);
  };
  const requestClose = () => {
    if (me && hasMeaningfulDraft(store, me.id)) dispatch({ type: "ask", dialog: { kind: "leave" } });
    else leave();
  };
  // Replace, so the bill's own back arrow does not reopen the wizard.
  const openSaved = () => {
    if (saved) router.replace(`/app/bill/${saved.expenseId}`);
  };
  const goBack = () => {
    if (saved) openSaved();
    else if (canGoBack && !busy && !pendingSave) dispatch({ type: "back" });
    else requestClose();
  };
  useBackHandler(!scanning && !asksRoomGroupFirst, goBack);

  return { submitting: busy, openingRecorded, save, correction, leave, requestClose, openSaved };
}
