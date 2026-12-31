"use client";

import { useTypeStepScan } from "./use-type-step-scan";
import { useVoiceStep } from "@/expenses/ui/voice/use-voice-step";
import type { TypeStepProps } from "./type-step";

export function useTypeStep(props: TypeStepProps) {
  const voice = useVoiceStep();
  const scan = useTypeStepScan({
    accountId: props.accountId,
    reviewClearSignal: props.reviewClearSignal,
    opensScanner: props.opensScanner,
    onScannerOpened: props.onScannerOpened,
    onScannerLeft: props.onScannerLeft,
    sharedImage: props.sharedImage,
    onSharedImageLeft: props.onSharedImageLeft,
    onScanningChange: props.onScanningChange,
    onTypeItems: props.onTypeItems,
    onReviewSubmit: props.onReviewSubmit,
    onScanShare: props.onScanShare,
    setVoiceResult: voice.setVoiceResult,
    setShowVoiceInput: voice.setShowVoiceInput,
    setVoiceError: voice.setVoiceError,
  });
  const {
    people,
    me,
    voiceInGroup = false,
    occurredOn,
    scanShareLabel,
    scanSharePending = false,
    scanShareError,
    onVoiceConfirm,
    children,
  } = props;
  return {
    ...scan,
    ...voice,
    people,
    me,
    voiceInGroup,
    occurredOn,
    scanShareLabel,
    scanSharePending,
    scanShareError,
    onVoiceConfirm,
    children,
  };
}

export type TypeStepState = ReturnType<typeof useTypeStep>;
