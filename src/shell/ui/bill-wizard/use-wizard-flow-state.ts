"use client";

import { useState } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { isContactPickerSupported } from "@/people/infrastructure/phone-contacts";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { useClientOnly, useMounted } from "@/shared/device/use-client-only";
import type { ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { DiscardDraftMode } from "@/expenses/ui/wizard/discard-draft-dialog";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Step } from "@/expenses/domain/wizard-modes";
import type { Me } from "@/people/domain/person";
import type { ExpenseConflict } from "./expense-conflict";
import type { EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";

export interface PreConfirmSnapshot {
  expenseId: string;
  itemCount: number;
  totalCents: number;
  draftTitle: string;
}

export function useWizardFlowState(me: Me | null) {
  const [billType, setBillType] = useState<ExpenseType | null>(null);
  const [step, setStep] = useState<Step>("type");
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const createGroupEnabled = useDraftStore((s) => s.createGroupEnabled);
  const createGroupName = useDraftStore((s) => s.createGroupName);
  const setCreateGroupEnabled = useDraftStore((s) => s.setCreateGroupEnabled);
  const setCreateGroupName = useDraftStore((s) => s.setCreateGroupName);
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
    result: SpokenExpense;
    resolvedParticipants: ResolvedParticipant[];
  } | null>(null);

  return {
    billType,
    setBillType,
    step,
    setStep,
    pendingGroupId,
    setPendingGroupId,
    isEditing,
    setIsEditing,
    createGroupEnabled,
    createGroupName,
    setCreateGroupEnabled,
    setCreateGroupName,
    mounted,
    hasContactPicker,
    isDmMode,
    setIsDmMode,
    reviewingScan,
    setReviewingScan,
    reviewClearSignal,
    setReviewClearSignal,
    pendingCandidate,
    setPendingCandidate,
    preConfirmSnapshot,
    setPreConfirmSnapshot,
    replaceDialogOpen,
    setReplaceDialogOpen,
    confirmations,
    updateConfirmations,
    resumedEditExpenseId,
    setResumedEditExpenseId,
    conflict,
    setConflict,
    editBase,
    setEditBase,
    dismissedThisMount,
    setDismissedThisMount,
    discardDialogOpen,
    setDiscardDialogOpen,
    discardDialogMode,
    setDiscardDialogMode,
    pendingType,
    setPendingType,
    leaveOpen,
    setLeaveOpen,
    pendingVoice,
    setPendingVoice,
  };
}

export type WizardFlow = ReturnType<typeof useWizardFlowState>;
