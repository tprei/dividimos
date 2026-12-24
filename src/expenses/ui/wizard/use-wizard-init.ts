"use client";

import { useDraftStore, selectCreatePending } from "@/expenses/application/draft-store";
import { getDraftOwner, setDraftOwner } from "@/expenses/application/draft-owner";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Step, WizardModes } from "@/expenses/domain/wizard-modes";
import type { Me } from "@/people/domain/person";
import { useDmQuickChargeInit } from "./use-dm-quick-charge-init";
import { useChatDraftInit } from "./use-chat-draft-init";
import { useEditDraftInit } from "./use-edit-draft-init";
import { useEntryGroupInit } from "./use-entry-group-init";
import { useEntryStepInit } from "./use-entry-step-init";

/**
 * Starts, or keeps, the draft behind a bill-type choice.
 *
 * Returning to the type step and picking the same kind of bill again is
 * navigation, not a reset. Minting a fresh draft there threw away items,
 * guests, payers and splits the user had already entered, with no warning and
 * no way back.
 */
export function selectDraftForType(
  draftStore: Pick<
    ReturnType<typeof useDraftStore.getState>,
    "expense" | "createExpense" | "updateExpense"
  >,
  type: ExpenseType,
  pendingGroupId: string | null,
): void {
  const draft = draftStore.expense;
  if (draft && draft.expenseType === type) {
    return;
  }

  if (type === "single_amount") {
    draftStore.createExpense("", "single_amount");
    return;
  }
  draftStore.createExpense("", "itemized", undefined, pendingGroupId ?? undefined);
}

export interface EditBaseVersion {
  expenseId: string;
  versionNo: number;
}

export interface WizardInitInput {
  modes: WizardModes;
  me: Me | null;
  step: string;
  editAttempt: number;
  onSetPendingGroupId: (groupId: string | null) => void;
  onSetBillType: (type: ExpenseType) => void;
  onSetStep: (step: Step) => void;
  onSetIsEditing: (isEditing: boolean) => void;
  onSetIsDmMode: (isDm: boolean) => void;
  onSetEditBase: (base: EditBaseVersion) => void;
}

export function ensureDraftOwnedBy(meId: string | null): void {
  if (meId === null) return;
  if (getDraftOwner() === meId) return;
  // A frozen create keeps its owner until the server confirms or refuses it.
  if (selectCreatePending(useDraftStore.getState())) return;
  if (useDraftStore.getState().expense !== null) {
    useDraftStore.getState().reset();
  }
  setDraftOwner(meId);
}

export function useWizardInit(input: WizardInitInput) {
  useDmQuickChargeInit(input);
  useChatDraftInit(input);
  useEditDraftInit(input);
  useEntryGroupInit(input);
  useEntryStepInit(input);
}
