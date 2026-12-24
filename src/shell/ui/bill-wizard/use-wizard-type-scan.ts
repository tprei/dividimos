"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { readEditIntent, writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import { buildScanDraftCandidate, type ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { replaceDraftWithScan } from "@/expenses/application/replace-draft-with-scan";
import {
  ensureDraftOwnedBy,
  selectDraftForType,
} from "@/expenses/ui/wizard/use-wizard-init";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";
import type { WizardSelection } from "./use-wizard-selection";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardTypeScanInput {
  me: WizardData["me"];
  flow: Pick<WizardFlow, "pendingGroupId" | "dialog" | "confirmations" | "dispatch">;
  selection: Pick<WizardSelection, "scanDraftContext" | "setScanDraftContext">;
  scanGroup: WizardGroupContext["scanGroup"];
}

export function useWizardTypeScan({
  me,
  flow,
  selection,
  scanGroup,
}: UseWizardTypeScanInput) {
  const { pendingGroupId, dialog, confirmations, dispatch } = flow;
  const { scanDraftContext, setScanDraftContext } = selection;

  const applyTypeSelect = useCallback(
    (type: ExpenseType) => {
      if (me) {
        ensureDraftOwnedBy(me.id);
        const draftStore = useDraftStore.getState();
        draftStore.setCurrentUser(me);
        selectDraftForType(draftStore, type, pendingGroupId);
        // Read the key from the store AFTER the transition: selectDraftForType can rotate it.
        writeDraftIntent({ kind: "create", draftKey: useDraftStore.getState().draftKey });
        dispatch({ type: "pick-group", groupId: null });
      }
      dispatch({ type: "open-bill", billType: type, step: "info" });
    },
    [me, pendingGroupId, dispatch],
  );

  const handleTypeSelect = useCallback(
    (type: ExpenseType) => {
      const liveStore = useDraftStore.getState();
      if (selectCreatePending(liveStore)) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      const draft = liveStore.expense;
      if (me && draft && readEditIntent(draft.id) !== null) {
        dispatch({ type: "ask", dialog: { kind: "discard", reason: "saved-edit", billType: type } });
        return;
      }
      if (
        me &&
        draft &&
        draft.expenseType !== type &&
        hasMeaningfulDraft(liveStore, me.id)
      ) {
        dispatch({ type: "ask", dialog: { kind: "discard", reason: "type-switch", billType: type } });
        return;
      }

      applyTypeSelect(type);
    },
    [me, applyTypeSelect, dispatch],
  );

  const applyScanReplacement = useCallback(
    (candidate: ScanDraftCandidate) => {
      if (selectCreatePending(useDraftStore.getState())) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      replaceDraftWithScan(candidate);
      dispatch({ type: "accept-scan" });
      setScanDraftContext(null);
    },
    [dispatch, setScanDraftContext],
  );

  const discardScannedReceipt = useCallback(() => {
    toast.success("Rascunho mantido. A nota escaneada foi descartada.");
    dispatch({ type: "discard-scan" });
    setScanDraftContext(null);
  }, [dispatch, setScanDraftContext]);

  const handleReviewSubmit = useCallback((result: ScannedReceipt, occurredOn: string) => {
    if (!me) return;
    if (selectCreatePending(useDraftStore.getState())) {
      toast.error(PENDING_CREATE_MESSAGE);
      return;
    }

    const liveStore = useDraftStore.getState();
    const candidate = buildScanDraftCandidate({
      result,
      occurredOn,
      groupId: scanDraftContext?.groupId ?? scanGroup?.group.id ?? null,
      participants: scanDraftContext?.participants ?? [me],
      guests: scanDraftContext?.guests ?? [],
      creatorId: me.id,
      nowIso: new Date().toISOString(),
    });

    if (!hasMeaningfulDraft(liveStore, me.id)) {
      applyScanReplacement(candidate);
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
          draftTitle: liveStore.expense?.title || "Nova conta",
        },
      },
    });
  }, [
    applyScanReplacement,
    confirmations.scanDraftChoice,
    discardScannedReceipt,
    me,
    scanDraftContext,
    scanGroup,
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

  return {
    applyTypeSelect,
    handleTypeSelect,
    applyScanReplacement,
    discardScannedReceipt,
    handleReviewSubmit,
    handleKeepDraft,
    handleReplaceDraft,
  };
}

export type WizardTypeScan = ReturnType<typeof useWizardTypeScan>;
