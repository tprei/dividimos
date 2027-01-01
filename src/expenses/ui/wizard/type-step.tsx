"use client";

import type { ReactNode } from "react";
import type { VoiceCandidate } from "@/expenses/application/voice-people";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { Person } from "@/people/domain/person";
import type { PhotoOnDevice } from "@/shared/device/use-shared-image";
import { useTypeStep } from "./use-type-step";
import { TypeStepScanReview, TypeStepScanner, TypeStepVoice, TypeStepDefault } from "./type-step-branches";

export interface TypeStepProps {
  people: VoiceCandidate[];
  me: Person | null;
  voiceInGroup?: boolean;
  occurredOn: string;
  /** Id of the signed-in account; a change invalidates any pending scan attempt. */
  accountId: string | null;
  reviewClearSignal?: number;
  /** Goes straight to the receipt camera, once. */
  opensScanner?: boolean;
  onScannerOpened?: () => void;
  onScannerLeft?: () => void;
  /** The image another app shared. The scanner opens reading it. */
  sharedImage?: PhotoOnDevice;
  /** The person went back from the shared image, to where it came from. */
  onSharedImageLeft?: () => void;
  onReviewSubmit: (result: ScannedReceipt, occurredOn: string) => void;
  onScanShare: (result: ScannedReceipt, occurredOn: string) => void;
  scanShareLabel?: string;
  scanSharePending?: boolean;
  scanShareError?: string | null;
  onVoiceConfirm: (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => void;
  onScanningChange: (scanning: boolean) => void;
  onTypeItems: () => void;
  /** The form these shortcuts belong to. */
  children: (shortcuts: { onScanReceipt: () => void; onVoiceExpense: () => void }) => ReactNode;
}

export function TypeStep(props: TypeStepProps) {
  const step = useTypeStep(props);
  if (step.scanResult) {
    return <TypeStepScanReview step={step} />;
  }
  if (step.showScanner) {
    return <TypeStepScanner step={step} />;
  }
  if (step.showVoiceInput) {
    return <TypeStepVoice step={step} />;
  }
  return <TypeStepDefault step={step} />;
}
