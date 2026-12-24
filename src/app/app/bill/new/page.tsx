"use client";

import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ItemizedBillForm, type ItemizedSectionKey } from "@/expenses/ui/wizard/itemized-bill-form";
import { ParticipantsDialog } from "@/expenses/ui/wizard/participants-dialog";
import { SingleBillForm } from "@/expenses/ui/wizard/single-bill-form";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-bill-review";
import type { ItemDivisionParticipant } from "@/expenses/ui/division/item-division-editor";
import { ReplaceDraftDialog } from "@/expenses/ui/wizard/replace-draft-dialog";
import { EditBillSkeleton, NewBillSkeleton, NewBillStepSkeleton } from "@/expenses/ui/wizard/new-bill-skeleton";
import type { ReceiptOcrResult } from "@/expenses/server/read-receipt";
import type { VoiceExpenseResult } from "@/expenses/server/parse-spoken-expense";
import { isContactPickerSupported, pickContacts } from "@/people/infrastructure/phone-contacts";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { defaultGroupName as defaultGroupNameOf } from "@/people/domain/display-name";
import { DraftResumeBanner } from "@/expenses/ui/wizard/draft-resume-banner";
import {
  DiscardDraftDialog,
  type DiscardDraftMode,
} from "@/expenses/ui/wizard/discard-draft-dialog";
import {
  clearDraftIntent,
  readDraftIntent,
  writeDraftIntent,
} from "@/expenses/infrastructure/draft-intent-storage";
import { refreshExpense } from "@/expenses/application/load-expenses";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { LedgerError, ledgerErrorMessage } from "@/shared/kernel/request-error";
import { groupIdOfSelection, selectCreatePending, useBillStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { IDLE_READ, type ResourceReadState } from "@/shared/kernel/read-state";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import { useShallow } from "zustand/react/shallow";
import { useMe } from "@/people/ui/use-me";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { useClientOnly, useMounted } from "@/shared/device/use-client-only";
import { meToUser } from "@/people/ui/use-auth";
import toast from "react-hot-toast";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseDetail, ExpenseType } from "@/ledger/domain/expense-record";
import { ExpenseConflictPanel } from "@/expenses/ui/wizard/expense-conflict-panel";
import type { User } from "@/people/domain/person";
import { ensureDraftOwnedBy, selectDraftForType, useWizardInit, type EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";
import { parseWizardModes, type Step } from "@/expenses/domain/wizard-modes";
import { planGroup, todayIsoDate, useWizardSubmit } from "@/expenses/ui/wizard/use-wizard-submit";
import { buildScanDraftCandidate, type ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { commitScanReplacement } from "@/expenses/application/replace-draft-with-scan";
import { voicePeople } from "@/expenses/domain/voice-people";
import {
  profileToUser,
  useScanDraftContext,
} from "@/expenses/ui/wizard/use-scan-draft-context";
import { useAssignmentRoomEntry } from "@/rooms/ui/open/use-open-room-from-draft";

const TypeStep = dynamic(
  () => import("@/expenses/ui/wizard/type-step").then((m) => ({ default: m.TypeStep })),
  {
    ssr: false,
    loading: NewBillStepSkeleton,
  },
);

const PENDING_CREATE_MESSAGE = "Salve a conta pendente antes de criar outra.";

type ExpenseConflict =
  | { status: "none" }
  | { status: "loading"; expenseId: string }
  | { status: "ready"; expenseId: string; staleVersionNo: number | null }
  | { status: "error"; expenseId: string };

const NO_CONFLICT: ExpenseConflict = { status: "none" };

function conflictPanelStatus(
  conflict: ExpenseConflict,
  latestDetail: ExpenseDetail | null,
  read: ResourceReadState,
): "loading" | "ready" | "error" {
  if (conflict.status === "error") return "error";
  if (latestDetail) return "ready";
  if (read.status === "error") return "error";
  return "loading";
}

function itemizedSectionFor(step: Step): ItemizedSectionKey {
  if (step === "items") return "items";
  if (step === "split" || step === "participants") return "split";
  if (step === "payer" || step === "summary") return "payment";
  return "account";
}

interface PreConfirmSnapshot {
  expenseId: string;
  itemCount: number;
  totalCents: number;
  draftTitle: string;
}

function NewBillPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const modes = useMemo(() => parseWizardModes(searchParams), [searchParams]);
  const editRead = useAppStore((s) =>
    modes.editExpenseId ? (s.reads[expenseReadKey(modes.editExpenseId)] ?? IDLE_READ) : IDLE_READ,
  );
  const me = useMe();
  const pendingSave = useBillStore(selectCreatePending);

  const store = useBillStore(
    useShallow((s) => ({
      expense: s.expense,
      totalAmountInput: s.totalAmountInput,
      participants: s.participants,
      guests: s.guests,
      items: s.items,
      payers: s.payers,
      splits: s.splits,
      billSplits: s.billSplits,
      occurredOn: s.occurredOn,
      receiptAccessKey: s.receiptAccessKey,
      groupPick: s.groupPick,
    })),
  );

  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore(useShallow((s) => s.groupOrder));
  const blockedUsers = useAppStore((s) => s.blockedUsers);
  const editDetail = useAppStore((s) =>
    modes.editExpenseId ? s.expenseDetails[modes.editExpenseId] ?? null : null,
  );

  const [billType, setBillType] = useState<ExpenseType | null>(null);
  const [step, setStep] = useState<Step>("type");
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const createGroupEnabled = useBillStore((s) => s.createGroupEnabled);
  const createGroupName = useBillStore((s) => s.createGroupName);
  const setCreateGroupEnabled = useBillStore((s) => s.setCreateGroupEnabled);
  const setCreateGroupName = useBillStore((s) => s.setCreateGroupName);
  const mounted = useMounted();
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const [isDmMode, setIsDmMode] = useState(false);
  const [reviewingScan, setReviewingScan] = useState(false);
  const [reviewClearSignal, setReviewClearSignal] = useState(0);
  const [pendingCandidate, setPendingCandidate] = useState<ScanDraftCandidate | null>(null);
  const [preConfirmSnapshot, setPreConfirmSnapshot] = useState<PreConfirmSnapshot | null>(null);
  const [replaceDialogOpen, setReplaceDialogOpen] = useState(false);
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me?.id ?? "");
  const [resumedEditExpenseId, setResumedEditExpenseId] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ExpenseConflict>({ status: "none" });
  const [editBase, setEditBase] = useState<EditBaseVersion | null>(null);
  const [dismissedThisMount, setDismissedThisMount] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [discardDialogMode, setDiscardDialogMode] = useState<DiscardDraftMode>("type-switch");
  const [pendingType, setPendingType] = useState<ExpenseType | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [pendingVoice, setPendingVoice] = useState<{
    result: VoiceExpenseResult;
    resolvedParticipants: ResolvedParticipant[];
  } | null>(null);

  const selectedGroupId = store.expense ? (store.expense.groupId || null) : pendingGroupId;

  const handleSelectGroup = useCallback(
    (selection: string | null) => {
      const billStore = useBillStore.getState();
      billStore.setGroupSelection(selection);
      setPendingGroupId(billStore.expense ? null : groupIdOfSelection(selection));
      if (selection === "dm") return;
      for (const p of [...billStore.participants]) {
        if (p.id !== me?.id) billStore.removeParticipant(p.id);
      }
      if (!selection || !me) return;
      const snapshot = useAppStore.getState().groups[selection];
      if (!snapshot) return;
      for (const member of snapshot.members) {
        if (member.userId === me.id || member.status !== "accepted") continue;
        billStore.addParticipant(profileToUser(member.user));
      }
    },
    [me],
  );

  const {
    scanDraftContext,
    setScanDraftContext,
    onSelectGroup: onScanSelectGroup,
    onAddParticipant: onScanAddParticipant,
    onRemoveParticipant: onScanRemoveParticipant,
    onAddGuest: onScanAddGuest,
    onRemoveGuest: onScanRemoveGuest,
    addGuestContacts,
  } = useScanDraftContext({
    me,
    reviewingScan,
    onSelectGroupDefault: handleSelectGroup,
  });

  const activeEditId = modes.editExpenseId ?? resumedEditExpenseId;
  const effectiveBaseVersionNo =
    editBase !== null && editBase.expenseId === activeEditId ? editBase.versionNo : null;

  const [conflictEditId, setConflictEditId] = useState(activeEditId);
  if (conflictEditId !== activeEditId) {
    setConflictEditId(activeEditId);
    setConflict(NO_CONFLICT);
  }

  const [editAttempt, setEditAttempt] = useState(0);
  useWizardInit({
    modes,
    me,
    step,
    editAttempt,
    onSetPendingGroupId: setPendingGroupId,
    onSetBillType: setBillType,
    onSetStep: setStep,
    onSetIsEditing: setIsEditing,
    onSetIsDmMode: setIsDmMode,
    onSetEditBase: setEditBase,
  });

  const handlePickContacts = useCallback(async () => {
    const result = await pickContacts();
    if (result.status === "cancelled") return;
    if (result.status === "unsupported") {
      toast.error("Seu dispositivo não suporta escolher contatos do celular.");
      return;
    }
    if (result.status === "permission_denied") {
      toast.error("Permissão de contatos negada. Verifique as configurações do app.");
      return;
    }
    if (result.status === "error") {
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
      return;
    }
    if (result.contacts.length === 0) {
      toast.error("Nenhum contato com telefone selecionado.");
      return;
    }
    addGuestContacts(result.contacts);
    toast.success(
      result.contacts.length === 1
        ? "Contato adicionado como convidado."
        : `${result.contacts.length} contatos adicionados como convidados.`,
    );
  }, [addGuestContacts]);

  const isTypeStep = step === "type";
  const isSingleFlow =
    !isTypeStep &&
    (store.expense?.expenseType === "single_amount" || billType === "single_amount");
  const groupSnapshots = useMemo(
    () =>
      groupOrder
        .map((id) => groups[id])
        .filter((g): g is GroupSnapshot => !!g && g.group.kind === "group"),
    [groupOrder, groups],
  );
  const selectedGroup = selectedGroupId ? groups[selectedGroupId] ?? null : null;
  const voicePeopleList = useMemo(
    () => voicePeople(selectedGroup, groups, groupOrder, me?.id ?? null, blockedUsers),
    [selectedGroup, groups, groupOrder, me, blockedUsers],
  );
  const scanGroup = selectedGroup ?? (
    modes.entryGroupId ? groups[modes.entryGroupId] ?? null : null
  );
  const scanRoomGroupId = scanDraftContext?.groupId ?? scanGroup?.group.id ?? null;
  const scanRoomInConversation =
    scanRoomGroupId !== null && groups[scanRoomGroupId]?.group.kind === "dm";
  const assignmentRoomEntry = useAssignmentRoomEntry({
    host: me ? { id: me.id, name: me.name } : null,
    groupId: scanRoomGroupId,
  });
  const activeParticipants = reviewingScan && scanDraftContext ? scanDraftContext.participants : store.participants;
  const activeGuests = reviewingScan && scanDraftContext ? scanDraftContext.guests : store.guests;
  const scanParticipants = useMemo<ItemDivisionParticipant[]>(() => {
    if (!me) return [];
    const others = activeParticipants.filter((participant) => participant.id !== me.id);
    return [
      { id: me.id, name: me.name, handle: me.handle, avatarUrl: me.avatarUrl ?? null, isGuest: false },
      ...others.map((participant) => ({
        id: participant.id,
        name: participant.name,
        handle: participant.handle,
        avatarUrl: participant.avatarUrl ?? null,
        isGuest: false,
      })),
      ...activeGuests.map((guest) => ({
        id: guest.id,
        name: guest.name,
        handle: null,
        avatarUrl: null,
        isGuest: true,
      })),
    ];
  }, [me, activeParticipants, activeGuests]);

  const [scanParticipantsOpen, setScanParticipantsOpen] = useState(false);

  const handleReviewingChange = useCallback(
    (reviewing: boolean) => {
      setReviewingScan(reviewing);
      if (!reviewing) {
        setScanDraftContext(null);
        return;
      }
      if (!me) return;
      const initialParticipants: User[] = [meToUser(me)];
      for (const member of scanGroup?.members ?? []) {
        if (member.userId === me.id || member.status !== "accepted") continue;
        initialParticipants.push(profileToUser(member.user));
      }
      setScanDraftContext({
        groupId: scanGroup?.group.id ?? null,
        participants: initialParticipants,
        guests: [],
      });
    },
    [me, scanGroup, setScanDraftContext],
  );

  const defaultGroupName = useMemo(
    () => defaultGroupNameOf([...store.participants, ...store.guests].map((person) => person.name)),
    [store.participants, store.guests],
  );

  const applyTypeSelect = useCallback(
    (type: ExpenseType) => {
      setBillType(type);
      if (me) {
        ensureDraftOwnedBy(me.id);
        const billStore = useBillStore.getState();
        billStore.setCurrentUser(meToUser(me));
        selectDraftForType(billStore, type, pendingGroupId);
        // Read the key from the store AFTER the transition: selectDraftForType can rotate it.
        writeDraftIntent({ kind: "create", draftKey: useBillStore.getState().draftKey });
        setPendingGroupId(null);
      }
      setStep("info");
    },
    [me, pendingGroupId],
  );

  const handleTypeSelect = useCallback(
    (type: ExpenseType) => {
      const liveStore = useBillStore.getState();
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
    [me, applyTypeSelect],
  );

  const applyScanReplacement = useCallback(
    (candidate: ScanDraftCandidate) => {
      if (selectCreatePending(useBillStore.getState())) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      commitScanReplacement(candidate);
      setBillType("itemized");
      setStep("items");
      setReviewingScan(false);
      setScanDraftContext(null);
    },
    [setScanDraftContext],
  );

  const discardScannedReceipt = useCallback(() => {
    toast.success("Rascunho mantido. A nota escaneada foi descartada.");
    setReviewClearSignal((s) => s + 1);
    setReviewingScan(false);
    setScanDraftContext(null);
  }, [setScanDraftContext]);

  const handleReviewSubmit = useCallback((result: ReceiptOcrResult, occurredOn: string) => {
    if (!me) return;
    if (selectCreatePending(useBillStore.getState())) {
      toast.error(PENDING_CREATE_MESSAGE);
      return;
    }

    const liveStore = useBillStore.getState();
    const candidate = buildScanDraftCandidate({
      result,
      occurredOn,
      groupId: scanDraftContext?.groupId ?? scanGroup?.group.id ?? null,
      participants: scanDraftContext?.participants ?? [meToUser(me)],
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
  ]);

  const handleKeepDraft = useCallback(() => {
    setReplaceDialogOpen(false);
    setPendingCandidate(null);
    setPreConfirmSnapshot(null);
    discardScannedReceipt();
  }, [discardScannedReceipt]);

  const handleReplaceDraft = useCallback(() => {
    if (!pendingCandidate) return;
    setReplaceDialogOpen(false);
    setPendingCandidate(null);
    setPreConfirmSnapshot(null);
    applyScanReplacement(pendingCandidate);
  }, [applyScanReplacement, pendingCandidate]);

  const applyVoiceConfirm = useCallback(
    (result: VoiceExpenseResult, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      const billStore = useBillStore.getState();
      billStore.setCurrentUser(meToUser(me));
      billStore.hydrateFromVoice(result, selectedGroupId ?? undefined);

      for (const rp of resolvedParticipants) {
        if (rp.type === "member") {
          billStore.addParticipant({
            id: rp.userId,
            email: "",
            handle: rp.handle,
            name: rp.name,
            avatarUrl: rp.avatarUrl,
            onboarded: true,
            createdAt: "",
          });
        } else {
          billStore.addGuest(rp.name);
        }
      }

      writeDraftIntent({ kind: "create", draftKey: useBillStore.getState().draftKey });
      setBillType(result.expenseType);
      setStep(result.expenseType === "itemized" ? "split" : "info");
    },
    [me, selectedGroupId],
  );

  const handleVoiceConfirm = useCallback(
    (result: VoiceExpenseResult, resolvedParticipants: ResolvedParticipant[]) => {
      if (!me) return;
      const liveStore = useBillStore.getState();
      if (selectCreatePending(liveStore)) {
        toast.error(PENDING_CREATE_MESSAGE);
        return;
      }
      if (hasMeaningfulDraft(liveStore, me.id)) {
        setPendingVoice({ result, resolvedParticipants });
        setDiscardDialogMode("voice");
        setDiscardDialogOpen(true);
        return;
      }
      applyVoiceConfirm(result, resolvedParticipants);
    },
    [me, applyVoiceConfirm],
  );

  const handleResumeDraft = useCallback(() => {
    const liveStore = useBillStore.getState();
    const draft = liveStore.expense;
    if (!draft) return;

    setBillType(draft.expenseType);
    if (draft.expenseType === "single_amount") {
      setStep("info");
    } else {
      if (liveStore.payers.length > 0) {
        setStep("payer");
      } else if (liveStore.items.length > 0) {
        setStep("items");
      } else {
        setStep("split");
      }
    }

    const intent = readDraftIntent();
    if (intent?.kind === "edit" && intent.expenseId === draft.id) {
      setIsEditing(true);
      setResumedEditExpenseId(intent.expenseId);
      setEditBase({ expenseId: intent.expenseId, versionNo: intent.expectedVersionNo });
    }
  }, []);

  const [resumedPendingSave, setResumedPendingSave] = useState(false);
  if (mounted && pendingSave && step === "type" && !resumedPendingSave) {
    setResumedPendingSave(true);
    handleResumeDraft();
  }

  const draftSummary = useMemo(() => {
    const isItemized = store.expense?.expenseType === "itemized";
    const named = store.expense?.title || null;
    return {
      // A draft that never got a name shows its contents, not the default placeholder.
      title: named,
      fallbackTitle: isItemized ? "Nova conta" : "Conta sem título",
      itemCount: store.items.length,
      totalCents: isItemized
        ? useBillStore.getState().getGrandTotal()
        : store.totalAmountInput,
      isItemized,
    };
  }, [store.expense?.expenseType, store.expense?.title, store.items.length, store.totalAmountInput]);

  const handleBannerDiscardRequest = useCallback(() => {
    setDiscardDialogMode("banner-discard");
    setDiscardDialogOpen(true);
  }, []);

  const handlePendingDiscardRequest = useCallback(() => {
    setDiscardDialogMode("pending-discard");
    setDiscardDialogOpen(true);
  }, []);

  const handleDiscardConfirm = useCallback(() => {
    if (discardDialogMode === "pending-discard") {
      useBillStore.getState().reset();
      clearDraftIntent();
      setDismissedThisMount(true);
      setStep("type");
      setDiscardDialogOpen(false);
      return;
    }
    if (selectCreatePending(useBillStore.getState())) {
      toast.error(PENDING_CREATE_MESSAGE);
      setDiscardDialogOpen(false);
      return;
    }
    if (discardDialogMode === "type-switch") {
      clearDraftIntent();
      if (pendingType) {
        applyTypeSelect(pendingType);
        setPendingType(null);
      }
    } else if (discardDialogMode === "voice") {
      if (pendingVoice) {
        applyVoiceConfirm(pendingVoice.result, pendingVoice.resolvedParticipants);
        setPendingVoice(null);
      }
    } else if (discardDialogMode === "banner-discard") {
      useBillStore.getState().reset();
      clearDraftIntent();
      setDismissedThisMount(true);
    }
    setDiscardDialogOpen(false);
  }, [discardDialogMode, pendingType, pendingVoice, applyTypeSelect, applyVoiceConfirm]);

  const handleDiscardKeep = useCallback(() => {
    setPendingType(null);
    setPendingVoice(null);
    setDiscardDialogOpen(false);
  }, []);

  const conflictAttempt = useRef(0);

  useEffect(() => {
    conflictAttempt.current += 1;
  }, [activeEditId]);

  const handleStaleVersion = useCallback(async () => {
    const editId = activeEditId;
    if (!editId) return;
    const attempt = ++conflictAttempt.current;
    const staleVersionNo = effectiveBaseVersionNo;
    setConflict({ status: "loading", expenseId: editId });
    try {
      await refreshExpense(editId);
    } catch (e) {
      if (attempt !== conflictAttempt.current) return;
      toast.error(ledgerErrorMessage(e));
      setConflict({ status: "error", expenseId: editId });
      return;
    }
    if (attempt !== conflictAttempt.current) return;
    if (!selectRecordedExpenseDetail(useAppStore.getState(), editId)) {
      setConflict({ status: "error", expenseId: editId });
      return;
    }
    setConflict({ status: "ready", expenseId: editId, staleVersionNo });
  }, [activeEditId, effectiveBaseVersionNo]);

  const scopedConflict =
    conflict.status !== "none" && conflict.expenseId === activeEditId ? conflict : NO_CONFLICT;

  const conflictDetail = useAppStore((s) =>
    activeEditId ? s.expenseDetails[activeEditId] ?? null : null,
  );
  const conflictRead = useAppStore((s) =>
    activeEditId ? (s.reads[expenseReadKey(activeEditId)] ?? IDLE_READ) : IDLE_READ,
  );
  const conflictVersionNo = conflictDetail?.expense.lastRecordedVersionNo ?? null;
  const latestConflictDetail =
    scopedConflict.status === "ready" &&
    conflictDetail !== null &&
    conflictVersionNo !== null &&
    (scopedConflict.staleVersionNo === null || conflictVersionNo > scopedConflict.staleVersionNo)
      ? conflictDetail
      : null;

  const handleAcceptConflict = useCallback(() => {
    const editId = activeEditId;
    if (!editId || !latestConflictDetail) return;
    const candidate = latestConflictDetail;
    if (candidate.expense.id !== editId) return;
    const versionNo = candidate.expense.lastRecordedVersionNo;
    const snapshot = useAppStore.getState().groups[candidate.expense.groupId];
    useBillStore.getState().hydrateFromDetail(candidate, snapshot?.members ?? []);
    setEditBase({ expenseId: editId, versionNo });
    const intent = readDraftIntent();
    if (intent?.kind === "edit" && intent.expenseId === editId) {
      writeDraftIntent({
        kind: "edit",
        expenseId: editId,
        expectedVersionNo: versionNo,
        draftKey: useBillStore.getState().draftKey,
      });
    }
    setConflict({ status: "none" });
    toast.success("Conta atualizada.");
  }, [activeEditId, latestConflictDetail]);

  const conflictPanel = scopedConflict.status !== "none" ? (
    <div className="px-4 pt-4">
      <ExpenseConflictPanel
        status={conflictPanelStatus(scopedConflict, latestConflictDetail, conflictRead)}
        detail={latestConflictDetail}
        onRetry={handleStaleVersion}
        onAccept={handleAcceptConflict}
      />
    </div>
  ) : null;
  const conflictBlockedReason =
    scopedConflict.status !== "none"
      ? "Tem uma versão mais recente desta conta."
      : null;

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
    if (me && hasMeaningfulDraft(store, me.id)) setLeaveOpen(true);
    else router.push(closeHref);
  };
  useBackHandler(!reviewingScan && isTypeStep, requestClose);
  const leaveDialog = (
    <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
      <DialogContent showCloseButton={false}>
        <DialogTitle>Sair desta conta?</DialogTitle>
        <DialogDescription>O rascunho fica salvo pra continuar depois.</DialogDescription>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setLeaveOpen(false)}>Continuar editando</Button>
          <Button className="flex-1" onClick={() => router.push(closeHref)}>Sair e guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  const discardDialog = (
    <DiscardDraftDialog
      open={discardDialogOpen}
      draftTitle={draftSummary.title ?? draftSummary.fallbackTitle}
      itemCount={draftSummary.itemCount}
      totalCents={draftSummary.totalCents}
      mode={discardDialogMode}
      isItemized={store.expense?.expenseType === "itemized"}
      onDiscard={handleDiscardConfirm}
      onKeep={handleDiscardKeep}
    />
  );

  if (!mounted || !me) return modes.editExpenseId ? <EditBillSkeleton /> : <NewBillSkeleton />;

  // Editing an expense we could not read would silently present an empty
  // wizard as though the user were creating a new bill.
  if (modes.editExpenseId && editDetail === null && editRead.status === "error") {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <SyncErrorState
          message={ledgerErrorMessage(new LedgerError(editRead.code))}
          onRetry={() => setEditAttempt((attempt) => attempt + 1)}
        />
      </div>
    );
  }

  if (modes.editExpenseId && !isEditing && editRead.status === "loading") return <EditBillSkeleton />;

  if (!isTypeStep && billType === "itemized") {
    return (
      <>
        <ItemizedBillForm
        key={`${store.expense?.id}:${effectiveBaseVersionNo ?? ""}`}
        me={me}
        groups={groupSnapshots}
        selectedGroupId={selectedGroupId}
        createGroupEnabled={createGroupEnabled}
        createGroupName={createGroupName}
        hasContactPicker={hasContactPicker}
        onSelectGroup={handleSelectGroup}
        onToggleCreateGroup={setCreateGroupEnabled}
        onCreateGroupName={setCreateGroupName}
        onAddParticipant={(profile) => useBillStore.getState().addParticipant(profileToUser(profile))}
        onRemoveParticipant={(id) => useBillStore.getState().removeParticipant(id)}
        onAddGuest={(name, phone) => useBillStore.getState().addGuest(name, phone)}
        onRemoveGuest={(id) => useBillStore.getState().removeGuest(id)}
        onPickContacts={handlePickContacts}
        onSubmit={submitItemized}
        onBack={requestClose}
        isEditing={isEditing}
        submitting={submitting}
        pendingSave={pendingSave}
        onDiscardRequest={handlePendingDiscardRequest}
        initialSection={itemizedSectionFor(step)}
        conflictPanel={conflictPanel}
        conflictBlocked={conflictBlockedReason !== null}
      />
        {leaveDialog}
        {discardDialog}
      </>
    );
  }

  if (isSingleFlow) {
    return (
      <>
        <SingleBillForm
        key={`${store.expense?.id}:${effectiveBaseVersionNo ?? ""}`}
        me={me}
        groups={groupSnapshots}
        initialGroupId={selectedGroupId}
        isDmMode={isDmMode}
        isEditing={isEditing}
        hasContactPicker={hasContactPicker}
        onPickContacts={handlePickContacts}
        onBack={requestClose}
        submit={submit}
        submitting={submitting}
        pendingSave={pendingSave}
        onDiscardRequest={handlePendingDiscardRequest}
        conflictPanel={conflictPanel}
        submitBlockedReason={conflictBlockedReason}
      />
        {leaveDialog}
        {discardDialog}
      </>
    );
  }

  return (
    <div className="mx-auto max-w-lg pb-[max(1.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
      {!reviewingScan && (
        <ScreenHeader title="Nova conta" action={
          <Button variant="ghost" size="icon" aria-label="Fechar" onClick={requestClose}>
            <X className="size-5" />
          </Button>
        } />
      )}
      {leaveDialog}

      {isTypeStep && mounted && me && store.expense && hasMeaningfulDraft(store, me.id) && !dismissedThisMount && !reviewingScan && (
        <div className="mt-3 px-4">
          <DraftResumeBanner
            title={draftSummary.title}
            itemCount={draftSummary.itemCount}
            totalCents={draftSummary.totalCents}
            onContinue={handleResumeDraft}
            onDiscardRequest={pendingSave ? undefined : handleBannerDiscardRequest}
          />
        </div>
      )}

      <div className={reviewingScan ? "px-4" : "px-4 pt-3"}>
        <TypeStep
          accountId={me?.id ?? null}
          people={voicePeopleList}
          me={me}
          voiceInGroup={selectedGroup !== null}
          participants={scanParticipants}
          occurredOn={store.occurredOn ?? todayIsoDate()}
          reviewClearSignal={reviewClearSignal}
          onTypeSelect={handleTypeSelect}
          onReviewSubmit={handleReviewSubmit}
          onScanShare={assignmentRoomEntry.shareReceipt}
          scanSharePending={assignmentRoomEntry.pending}
          scanShareError={assignmentRoomEntry.error}
          scanInGroup={scanRoomGroupId !== null}
          scanInConversation={scanRoomInConversation}
          onVoiceConfirm={handleVoiceConfirm}
          onReviewingChange={handleReviewingChange}
          onManageParticipants={() => setScanParticipantsOpen(true)}
        />
      </div>
      {me && (
        <ParticipantsDialog
          open={scanParticipantsOpen}
          onOpenChange={setScanParticipantsOpen}
          description={
            reviewingScan
              ? "Quem entra na divisão manual."
              : "Quem divide esta conta."
          }
          participants={{
            me,
            participants: reviewingScan && scanDraftContext ? scanDraftContext.participants : store.participants,
            guests: reviewingScan && scanDraftContext ? scanDraftContext.guests : store.guests,
            selectedGroupId: reviewingScan && scanDraftContext ? scanDraftContext.groupId : selectedGroupId,
            groups: groupSnapshots,
            createGroup: { enabled: createGroupEnabled, name: createGroupName },
            onToggleCreateGroup: setCreateGroupEnabled,
            onCreateGroupName: setCreateGroupName,
            onSelectGroup: onScanSelectGroup,
            onAddParticipant: onScanAddParticipant,
            onRemoveParticipant: onScanRemoveParticipant,
            onAddGuest: onScanAddGuest,
            onRemoveGuest: onScanRemoveGuest,
            hasContactPicker,
            onPickContacts: handlePickContacts,
          }}
        />
      )}
      <ReplaceDraftDialog
        open={replaceDialogOpen}
        draftTitle={preConfirmSnapshot?.draftTitle ?? "Nova conta"}
        itemCount={preConfirmSnapshot?.itemCount ?? 0}
        totalCents={preConfirmSnapshot?.totalCents ?? 0}
        onReplace={handleReplaceDraft}
        onKeep={handleKeepDraft}
        onRemember={(choice) => updateConfirmations({ scanDraftChoice: choice })}
      />
      {discardDialog}
    </div>
  );
}

export default function NewBillPage() {
  return (
    <Suspense fallback={<NewBillSkeleton />}>
      <NewBillPageContent />
    </Suspense>
  );
}
