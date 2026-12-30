"use client";

import { useCallback } from "react";
import type { useRouter } from "next/navigation";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { planGroup, useWizardSubmit, type SavedBill } from "@/expenses/ui/wizard/use-wizard-submit";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { useGuestCorrection } from "@/settlements/ui/pay/use-guest-correction";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardSelection } from "./use-wizard-selection";
import type { WizardGroupContext } from "./use-wizard-group-context";
import type { WizardConflict } from "./use-wizard-conflict";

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

  const { settleGuests, guestCorrectionDialog } = useGuestCorrection();
  const { submitting, openingRecorded, submit } = useWizardSubmit({
    router,
    editExpenseId: activeEditId,
    expectedVersionNo: effectiveBaseVersionNo,
    beforeEdit: settleGuests,
    onStaleVersion: handleStaleVersion,
    onSaved: useCallback((bill: SavedBill) => dispatch({ type: "saved", bill }), [dispatch]),
  });

  const save = () => {
    if (me) void submit(() => planGroup({ meId: me.id, defaultGroupName }));
  };

  let closeHref = "/app";
  if (isDmMode && modes.dm) closeHref = `/app/conversations/${modes.dm.userId}`;
  else if (isEditing && activeEditId) closeHref = `/app/bill/${activeEditId}`;

  const requestClose = () => {
    if (me && hasMeaningfulDraft(store, me.id)) dispatch({ type: "ask", dialog: { kind: "leave" } });
    else router.push(closeHref);
  };
  // Replace, so the bill's own back arrow does not reopen the wizard.
  const openSaved = () => {
    if (saved) router.replace(`/app/bill/${saved.expenseId}`);
  };
  const goBack = () => {
    if (saved) openSaved();
    else if (canGoBack && !submitting && !pendingSave) dispatch({ type: "back" });
    else requestClose();
  };
  useBackHandler(!scanning && !asksRoomGroupFirst, goBack);

  return { submitting, openingRecorded, save, closeHref, requestClose, openSaved, guestCorrectionDialog };
}
