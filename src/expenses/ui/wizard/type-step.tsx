"use client";

import type { ReactNode } from "react";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { BillPerson } from "@/expenses/domain/bill-people";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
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
  participants: BillPerson[];
  occurredOn: string;
  /** Id of the signed-in account; a change invalidates any pending scan attempt. */
  accountId: string | null;
  reviewClearSignal?: number;
  /** Goes straight to the receipt camera, once. */
  opensScanner?: boolean;
  onScannerOpened?: () => void;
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
  /** The form these shortcuts belong to. */
  children: (shortcuts: { onScanReceipt: () => void; onVoiceExpense: () => void }) => ReactNode;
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
