"use client";

import { useDraftStore, selectCreatePending } from "@/expenses/application/draft-store";
import { getDraftOwner, setDraftOwner } from "@/expenses/application/draft-owner";
import type { BillScreen } from "@/expenses/domain/bill-progress";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import type { Me } from "@/people/domain/person";
import { useDmQuickChargeInit } from "./use-dm-quick-charge-init";
import { useChatDraftInit } from "./use-chat-draft-init";
import { useEditDraftInit } from "./use-edit-draft-init";
import { useResumeInit } from "./use-resume-init";

export interface EditBaseVersion {
  expenseId: string;
  versionNo: number;
}

export interface WizardInitInput {
  modes: WizardModes;
  me: Me | null;
  editAttempt: number;
  resumedEditExpenseId: string | null;
  /** The draft is ready, and this is where it goes on. */
  onOpen: (screen: BillScreen) => void;
  onSetIsEditing: (isEditing: boolean) => void;
  onSetIsDmMode: (isDm: boolean) => void;
  onSetEditBase: (base: EditBaseVersion) => void;
  /** A link filled in a new bill. `start` puts it in the draft, once nothing has to be asked first. */
  onStartNew: (start: () => void) => void;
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
  useResumeInit(input);
}
