"use client";

import { useTypeStepScan } from "./use-type-step-scan";
import { useTypeStepVoice } from "./use-type-step-voice";
import type { TypeStepProps } from "./type-step";

export function useTypeStep(props: TypeStepProps) {
  const voice = useTypeStepVoice();
  const scan = useTypeStepScan({
    accountId: props.accountId,
    reviewClearSignal: props.reviewClearSignal,
    opensScanner: props.opensScanner,
    onScannerOpened: props.onScannerOpened,
    onReviewingChange: props.onReviewingChange,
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
    participants,
    scanSharePending = false,
    scanShareError,
    scanInGroup = false,
    scanInConversation = false,
    onVoiceConfirm,
    onManageParticipants,
    children,
  } = props;
  return {
    ...scan,
    ...voice,
    people,
    me,
    voiceInGroup,
    participants,
    occurredOn,
    scanSharePending,
    scanShareError,
    scanInGroup,
    scanInConversation,
    onVoiceConfirm,
    onManageParticipants,
    children,
  };
}

export type TypeStepState = ReturnType<typeof useTypeStep>;
