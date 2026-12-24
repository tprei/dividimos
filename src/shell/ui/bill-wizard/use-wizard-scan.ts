"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { hasOnlyFirstAnswer, nextScreen } from "@/expenses/domain/bill-progress";
import { hasMeaningfulDraft, UNTITLED_BILL } from "@/expenses/domain/draft-content";
import { buildScanDraftCandidate, type ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { replaceDraftWithScan } from "@/expenses/application/replace-draft-with-scan";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";
import type { WizardSelection } from "./use-wizard-selection";
import { PENDING_CREATE_MESSAGE } from "./pending-create";
import { askBeforeReplacingEdit } from "./saved-edit-question";

interface UseWizardScanInput {
  me: WizardData["me"];
  flow: Pick<WizardFlow, "dialog" | "ownsDraft" | "confirmations" | "dispatch">;
  scan: WizardSelection["scan"];
  startGroup: WizardGroupContext["startGroup"];
}

export function useWizardScan({ me, flow, scan, startGroup }: UseWizardScanInput) {
  const { dialog, ownsDraft, confirmations, dispatch } = flow;
  const { scanDraftContext, setScanDraftContext } = scan;

  const applyScanReplacement = useCallback(
    (candidate: ScanDraftCandidate) => {
      if (!me) return;
      if (selectCreatePending(useDraftStore.getState())) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      replaceDraftWithScan(candidate);
      dispatch({ type: "accept-scan" });
      dispatch({ type: "open-bill", ...nextScreen(useDraftStore.getState(), me.id) });
      setScanDraftContext(null);
    },
    [me, dispatch, setScanDraftContext],
  );

  const discardScannedReceipt = useCallback(() => {
    toast.success("Rascunho mantido. A nota escaneada foi descartada.");
    dispatch({ type: "discard-scan" });
    setScanDraftContext(null);
  }, [dispatch, setScanDraftContext]);

  const handleReviewSubmit = useCallback((result: ScannedReceipt, occurredOn: string) => {
    if (!me) return;
    const liveStore = useDraftStore.getState();
    if (selectCreatePending(liveStore)) {
      toast.error(PENDING_CREATE_MESSAGE);
      return;
    }

    const candidate = buildScanDraftCandidate({
      result,
      occurredOn,
      groupId: scanDraftContext?.groupId ?? startGroup?.group.id ?? null,
      participants: scanDraftContext?.participants ?? [me],
      guests: scanDraftContext?.guests ?? [],
      creatorId: me.id,
      nowIso: new Date().toISOString(),
    });

    // A remembered "replace the draft" answer says nothing about an edit left open.
    if (!ownsDraft && askBeforeReplacingEdit(dispatch, () => applyScanReplacement(candidate), discardScannedReceipt)) {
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

    dispatch({
      type: "ask",
      dialog: {
        kind: "replace",
        candidate,
        draft: {
          itemCount: liveStore.items.length,
          totalCents: liveStore.getGrandTotal(),
          draftTitle: liveStore.expense?.title || UNTITLED_BILL,
        },
      },
    });
  }, [
    applyScanReplacement,
    confirmations.scanDraftChoice,
    discardScannedReceipt,
    me,
    ownsDraft,
    scanDraftContext,
    startGroup,
    dispatch,
  ]);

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
