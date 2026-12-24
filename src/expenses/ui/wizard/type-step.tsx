"use client";

import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ItemDivisionParticipant } from "@/expenses/ui/division/item-division-editor";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { useTypeStep } from "./use-type-step";
import {
  TypeStepScanReview,
  TypeStepScanProcessing,
  TypeStepScanner,
  TypeStepVoice,
  TypeStepDefault,
} from "./type-step-branches";

export interface TypeStepProps {
  people: Person[];
  me: Person | null;
  voiceInGroup?: boolean;
  participants: ItemDivisionParticipant[];
  occurredOn: string;
  /** Id of the signed-in account; a change invalidates any pending scan attempt. */
  accountId: string | null;
  reviewClearSignal?: number;
  onTypeSelect: (type: ExpenseType) => void;
  onReviewSubmit: (result: ScannedReceipt, occurredOn: string) => void;
  onScanShare: (
    result: ScannedReceipt,
    occurredOn: string,
    splitModes: readonly ClaimMode[],
  ) => void;
  scanSharePending?: boolean;
  scanShareError?: string | null;
  scanInGroup?: boolean;
  scanInConversation?: boolean;
  onVoiceConfirm: (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => void;
  onReviewingChange: (reviewing: boolean) => void;
  onManageParticipants: () => void;
}

export function TypeStep(props: TypeStepProps) {
  const step = useTypeStep(props);
  if (step.scanResult) {
    return <TypeStepScanReview step={step} />;
  }
  if (step.scanProcessingPhoto) {
    return <TypeStepScanProcessing step={step} />;
  }
  if (step.showScanner) {
    return <TypeStepScanner step={step} />;
  }
  if (step.showVoiceInput) {
    return <TypeStepVoice step={step} />;
  }
  return <TypeStepDefault step={step} />;
}
