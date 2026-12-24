"use client";

import { useCallback } from "react";
import type { useRouter } from "next/navigation";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { planGroup, useWizardSubmit } from "@/expenses/ui/wizard/use-wizard-submit";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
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
  flow: Pick<WizardFlow, "isDmMode" | "isEditing" | "reviewingScan" | "dispatch">;
  selection: Pick<WizardSelection, "activeEditId" | "effectiveBaseVersionNo">;
  conflict: Pick<WizardConflict, "handleStaleVersion">;
  group: Pick<WizardGroupContext, "isTypeStep" | "defaultGroupName">;
}

export function useWizardSubmitClose({
  router,
  modes,
  me,
  store,
  flow,
  selection,
  conflict,
  group,
}: UseWizardSubmitCloseInput) {
  const { isDmMode, isEditing, reviewingScan, dispatch } = flow;
  const { activeEditId, effectiveBaseVersionNo } = selection;
  const { handleStaleVersion } = conflict;
  const { isTypeStep, defaultGroupName } = group;

  const { submitting, submit } = useWizardSubmit({
    router,
    editExpenseId: activeEditId,
    expectedVersionNo: effectiveBaseVersionNo,
    onStaleVersion: handleStaleVersion,
  });

  const submitItemized = useCallback(async (): Promise<boolean> => {
    if (!me) return false;
    return submit(() => planGroup({
      meId: me.id,
      defaultGroupName,
    }));
  }, [me, submit, defaultGroupName]);

  const closeHref = isDmMode && modes.dm ? `/app/conversations/${modes.dm.userId}` : isEditing && activeEditId ? `/app/bill/${activeEditId}` : "/app";
  const requestClose = () => {
    if (me && hasMeaningfulDraft(store, me.id)) dispatch({ type: "ask", dialog: { kind: "leave" } });
    else router.push(closeHref);
  };
  useBackHandler(!reviewingScan && isTypeStep, requestClose);

  return { submitting, submit, submitItemized, closeHref, requestClose };
}

export type WizardSubmitClose = ReturnType<typeof useWizardSubmitClose>;
