"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import { buildScanDraftCandidate, type ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { replaceDraftWithScan } from "@/expenses/application/replace-draft-with-scan";
import {
  ensureDraftOwnedBy,
  selectDraftForType,
} from "@/expenses/ui/wizard/use-wizard-init";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { WizardData } from "./use-wizard-data";
import type { PreConfirmSnapshot, WizardFlow } from "./use-wizard-flow-state";
import type { WizardGroupContext } from "./use-wizard-group-context";
import type { WizardSelection } from "./use-wizard-selection";
import { PENDING_CREATE_MESSAGE } from "./pending-create";

interface UseWizardTypeScanInput {
  me: WizardData["me"];
  flow: Pick<
    WizardFlow,
    | "pendingGroupId"
    | "pendingCandidate"
    | "confirmations"
    | "setBillType"
    | "setStep"
    | "setPendingGroupId"
    | "setReviewClearSignal"
    | "setReviewingScan"
    | "setPendingCandidate"
    | "setPreConfirmSnapshot"
    | "setReplaceDialogOpen"
    | "setPendingType"
    | "setDiscardDialogMode"
    | "setDiscardDialogOpen"
  >;
  selection: Pick<WizardSelection, "scanDraftContext" | "setScanDraftContext">;
  scanGroup: WizardGroupContext["scanGroup"];
}

export function useWizardTypeScan({
  me,
  flow,
  selection,
  scanGroup,
}: UseWizardTypeScanInput) {
  const {
    pendingGroupId, pendingCandidate, confirmations,
    setBillType, setStep, setPendingGroupId, setReviewClearSignal, setReviewingScan,
    setPendingCandidate, setPreConfirmSnapshot, setReplaceDialogOpen,
    setPendingType, setDiscardDialogMode, setDiscardDialogOpen,
  } = flow;
  const { scanDraftContext, setScanDraftContext } = selection;

  const applyTypeSelect = useCallback(
    (type: ExpenseType) => {
      setBillType(type);
      if (me) {
        ensureDraftOwnedBy(me.id);
        const draftStore = useDraftStore.getState();
        draftStore.setCurrentUser(me);
        selectDraftForType(draftStore, type, pendingGroupId);
        // Read the key from the store AFTER the transition: selectDraftForType can rotate it.
        writeDraftIntent({ kind: "create", draftKey: useDraftStore.getState().draftKey });
        setPendingGroupId(null);
      }
      setStep("info");
    },
    [me, pendingGroupId, setBillType, setStep, setPendingGroupId],
  );

  const handleTypeSelect = useCallback(
    (type: ExpenseType) => {
      const liveStore = useDraftStore.getState();
      if (selectCreatePending(liveStore)) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      const currentType = liveStore.expense?.expenseType;
      if (
        me &&
        liveStore.expense &&
        currentType !== type &&
        hasMeaningfulDraft(liveStore, me.id)
      ) {
        setPendingType(type);
        setDiscardDialogMode("type-switch");
        setDiscardDialogOpen(true);
        return;
      }

      applyTypeSelect(type);
    },
    [me, applyTypeSelect, setPendingType, setDiscardDialogMode, setDiscardDialogOpen],
  );

  const applyScanReplacement = useCallback(
    (candidate: ScanDraftCandidate) => {
      if (selectCreatePending(useDraftStore.getState())) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      replaceDraftWithScan(candidate);
      setBillType("itemized");
      setStep("items");
      setReviewingScan(false);
      setScanDraftContext(null);
    },
    [setBillType, setStep, setReviewingScan, setScanDraftContext],
  );

  const discardScannedReceipt = useCallback(() => {
    toast.success("Rascunho mantido. A nota escaneada foi descartada.");
    setReviewClearSignal((s) => s + 1);
    setReviewingScan(false);
    setScanDraftContext(null);
  }, [setReviewClearSignal, setReviewingScan, setScanDraftContext]);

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

    const snapshot: PreConfirmSnapshot = {
      expenseId: liveStore.expense?.id ?? "",
      itemCount: liveStore.items.length,
      totalCents: liveStore.getGrandTotal(),
      draftTitle: liveStore.expense?.title || "Nova conta",
    };

    setPendingCandidate(candidate);
    setPreConfirmSnapshot(snapshot);
    setReplaceDialogOpen(true);
  }, [
    applyScanReplacement,
    confirmations.scanDraftChoice,
    discardScannedReceipt,
    me,
    scanDraftContext,
    scanGroup,
    setPendingCandidate,
    setPreConfirmSnapshot,
    setReplaceDialogOpen,
  ]);

  const handleKeepDraft = useCallback(() => {
    setReplaceDialogOpen(false);
    setPendingCandidate(null);
    setPreConfirmSnapshot(null);
    discardScannedReceipt();
  }, [discardScannedReceipt, setReplaceDialogOpen, setPendingCandidate, setPreConfirmSnapshot]);

  const handleReplaceDraft = useCallback(() => {
    if (!pendingCandidate) return;
    setReplaceDialogOpen(false);
    setPendingCandidate(null);
    setPreConfirmSnapshot(null);
    applyScanReplacement(pendingCandidate);
  }, [applyScanReplacement, pendingCandidate, setReplaceDialogOpen, setPendingCandidate, setPreConfirmSnapshot]);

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
