"use client";

import { useCallback, useState } from "react";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";

export function useTypeStepVoice() {
  const [showVoiceInput, setShowVoiceInput] = useState(false);
  const [voiceResult, setVoiceResult] = useState<SpokenExpense | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const handleVoiceResult = useCallback((result: SpokenExpense) => {
    setVoiceResult(result);
    setVoiceError(null);
  }, []);

  const handleVoiceRecordStart = useCallback(() => {
    setVoiceResult(null);
    setVoiceError(null);
  }, []);

  const handleVoiceError = useCallback((message: string) => {
    setVoiceError(message);
  }, []);

  const handleVoiceCancel = useCallback(() => {
    setVoiceResult(null);
    setShowVoiceInput(false);
  }, []);

  return {
    showVoiceInput,
    setShowVoiceInput,
    voiceResult,
    setVoiceResult,
    voiceError,
    setVoiceError,
    handleVoiceResult,
    handleVoiceRecordStart,
    handleVoiceError,
    handleVoiceCancel,
  };
}
