"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { takeBillToGroup } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import { hasOnlyFirstAnswer, nextScreen } from "@/expenses/domain/bill-progress";
import { draftSummary, hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { buildScanDraftCandidate, type ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { replaceDraftWithScan } from "@/expenses/application/replace-draft-with-scan";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { refuseWhileSavePending } from "@/expenses/ui/wizard/pending-create";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";
import { askBeforeReplacingEdit } from "./saved-edit-question";

interface UseWizardScanInput {
  me: WizardData["me"];
  flow: Pick<WizardFlow, "dialog" | "ownsDraft" | "confirmations" | "dispatch">;
  startGroup: WizardGroupContext["startGroup"];
  leaveReceipt: WizardGroupContext["assignmentRoomEntry"]["leaveReceipt"];
}

export function useWizardScan({ me, flow, startGroup, leaveReceipt }: UseWizardScanInput) {
  const { dialog, ownsDraft, confirmations, dispatch } = flow;

  const applyScanReplacement = useCallback(
    (candidate: ScanDraftCandidate) => {
      if (!me || refuseWhileSavePending()) return;
      replaceDraftWithScan(candidate);
      if (candidate.expense.groupId) takeBillToGroup(candidate.expense.groupId, me);
      leaveReceipt();
      dispatch({ type: "accept-scan" });
      dispatch({ type: "open-bill", ...nextScreen(useDraftStore.getState(), me.id) });
    },
    [me, dispatch, leaveReceipt],
  );

  const discardScannedReceipt = useCallback(() => {
    toast.success("Rascunho mantido. A nota escaneada foi descartada.");
    leaveReceipt();
    dispatch({ type: "discard-scan" });
  }, [dispatch, leaveReceipt]);

  const handleReviewSubmit = useCallback(
    (result: ScannedReceipt, occurredOn: string) => {
      if (!me || refuseWhileSavePending()) return;
      const liveStore = useDraftStore.getState();

      const candidate = buildScanDraftCandidate({
        result,
        occurredOn,
        groupId: startGroup?.group.id ?? null,
        participants: [me],
        creatorId: me.id,
        nowIso: new Date().toISOString(),
      });

      // A remembered "replace the draft" answer says nothing about an edit left open.
      if (
        !ownsDraft &&
        askBeforeReplacingEdit(dispatch, () => applyScanReplacement(candidate), discardScannedReceipt)
      ) {
        return;
      }

      if (!hasMeaningfulDraft(liveStore, me.id)) {
        applyScanReplacement(candidate);
        return;
      }

      // The receipt answers how much. The name typed right before it still counts.
      if (ownsDraft && hasOnlyFirstAnswer(liveStore, me.id)) {
        const title = liveStore.expense?.title.trim() || candidate.expense.title;
        applyScanReplacement({ ...candidate, expense: { ...candidate.expense, title } });
        return;
      }

      if (confirmations.scanDraftChoice === "replace") {
        applyScanReplacement(candidate);
        toast.success("Rascunho substituído pela nota escaneada.");
        return;
      }
      if (confirmations.scanDraftChoice === "keep") {
        discardScannedReceipt();
        return;
      }

      dispatch({ type: "ask", dialog: { kind: "replace", candidate, draft: draftSummary(liveStore) } });
    },
    [applyScanReplacement, confirmations.scanDraftChoice, discardScannedReceipt, me, ownsDraft, startGroup, dispatch],
  );

  const handleKeepDraft = useCallback(() => {
    dispatch({ type: "close-dialog" });
    discardScannedReceipt();
  }, [discardScannedReceipt, dispatch]);

  const handleReplaceDraft = useCallback(() => {
    if (dialog?.kind !== "replace") return;
    dispatch({ type: "close-dialog" });
    applyScanReplacement(dialog.candidate);
  }, [applyScanReplacement, dialog, dispatch]);

  return { handleReviewSubmit, handleKeepDraft, handleReplaceDraft };
}
