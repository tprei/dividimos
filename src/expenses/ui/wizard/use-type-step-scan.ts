"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useSearchParams } from "next/navigation";
import { useAiConsentGate } from "@/expenses/ui/consent/use-ai-consent-gate";
import { scanReceipt } from "@/expenses/application/scan-receipt";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { TypeStepProps } from "./type-step";

export interface ScanAttempt {
  accountId: string | null;
  accountEpoch: number;
  controller: AbortController;
}

type TypeStepScanInput = Pick<
  TypeStepProps,
  "accountId" | "reviewClearSignal" | "onReviewingChange" | "onReviewSubmit" | "onScanShare"
> & {
  setVoiceResult: Dispatch<SetStateAction<SpokenExpense | null>>;
  setShowVoiceInput: Dispatch<SetStateAction<boolean>>;
  setVoiceError: Dispatch<SetStateAction<string | null>>;
};

export function useTypeStepScan({
  accountId,
  reviewClearSignal = 0,
  onReviewingChange,
  onReviewSubmit,
  onScanShare,
  setVoiceResult,
  setShowVoiceInput,
  setVoiceError,
}: TypeStepScanInput) {
  const searchParams = useSearchParams();
  const { requestConsent, dialogProps } = useAiConsentGate();

  const [showScanner, setShowScanner] = useState(false);
  const [scanProcessing, setScanProcessing] = useState(false);
  const [scanProcessingPhoto, setScanProcessingPhoto] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScannedReceipt | null>(null);

  const attemptRef = useRef<ScanAttempt | null>(null);
  const accountRef = useRef(accountId);
  const accountEpochRef = useRef(0);
  const accountChanged = accountRef.current !== accountId;
  if (accountChanged) {
    accountRef.current = accountId;
    accountEpochRef.current += 1;
    const attempt = attemptRef.current;
    attemptRef.current = null;
    attempt?.controller.abort();
  }

  const isCurrentAttempt = useCallback((attempt: ScanAttempt): boolean => {
    return (
      attemptRef.current === attempt &&
      attempt.accountId === accountRef.current &&
      attempt.accountEpoch === accountEpochRef.current &&
      !attempt.controller.signal.aborted
    );
  }, []);

  const invalidateAttempt = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = null;
    attempt?.controller.abort();
  }, []);

  const resetScanState = useCallback(() => {
    invalidateAttempt();
    setScanResult(null);
    setScanProcessing(false);
    setScanProcessingPhoto(false);
    setScanError(null);
  }, [invalidateAttempt]);

  // Unmount cleanup aborts any in-flight attempt without touching React state.
  useEffect(() => {
    return () => {
      const attempt = attemptRef.current;
      attemptRef.current = null;
      attempt?.controller.abort();
    };
  }, []);
  // Account changes invalidate synchronously during render so an old
  // continuation cannot win the interval before effects run.
  useLayoutEffect(() => {
    if (!accountChanged) return;
    resetScanState();
    setVoiceResult(null);
    setShowVoiceInput(false);
    setVoiceError(null);
    setShowScanner(false);
  }, [accountChanged, resetScanState, setVoiceResult, setShowVoiceInput, setVoiceError]);

  const scanParamRef = useRef(false);
  useEffect(() => {
    if (scanParamRef.current) return;
    if (!searchParams.get("scan")) return;
    if (showScanner || scanResult) return;
    if (accountId === null) return;
    scanParamRef.current = true;
    requestConsent(() => setShowScanner(true));
  }, [searchParams, showScanner, scanResult, accountId, requestConsent]);

  const openScanner = useCallback(() => {
    requestConsent(() => setShowScanner(true));
  }, [requestConsent]);

  const reviewing = scanResult !== null;
  useEffect(() => {
    onReviewingChange(reviewing);
    return () => onReviewingChange(false);
  }, [reviewing, onReviewingChange]);

  const lastClearSignalRef = useRef(reviewClearSignal);
  useEffect(() => {
    if (reviewClearSignal !== lastClearSignalRef.current) {
      lastClearSignalRef.current = reviewClearSignal;
      resetScanState();
    }
  }, [reviewClearSignal, resetScanState]);

  const handleScanProcess = useCallback(async (file: File) => {
    const previous = attemptRef.current;
    previous?.controller.abort();
    const attempt: ScanAttempt = {
      accountId: accountRef.current,
      accountEpoch: accountEpochRef.current,
      controller: new AbortController(),
    };
    attemptRef.current = attempt;
    setScanProcessing(true);
    setScanProcessingPhoto(true);
    setScanError(null);
    try {
      const result = await scanReceipt(file, attempt.controller.signal);
      if (!isCurrentAttempt(attempt)) return;
      setScanResult(result);
      setShowScanner(false);
    } catch (err) {
      if (!isCurrentAttempt(attempt)) return;
      const message = err instanceof Error ? err.message : "Erro ao processar imagem";
      resetScanState();
      setScanError(message);
    } finally {
      if (isCurrentAttempt(attempt)) {
        setScanProcessing(false);
        setScanProcessingPhoto(false);
      }
    }
  }, [isCurrentAttempt, resetScanState]);

  const handleScanConfirm = useCallback((result: ScannedReceipt, occurredOn: string) => {
    onReviewSubmit(result, occurredOn);
  }, [onReviewSubmit]);

  const handleScanShare = useCallback(
    (
      result: ScannedReceipt,
      occurredOn: string,
      splitModes: readonly ClaimMode[],
    ) => {
      onScanShare(result, occurredOn, splitModes);
    },
    [onScanShare],
  );

  const handleScanCancel = useCallback(() => {
    setScanResult(null);
  }, []);

  return {
    showScanner,
    setShowScanner,
    scanProcessing,
    scanProcessingPhoto,
    scanError,
    scanResult,
    openScanner,
    resetScanState,
    handleScanProcess,
    handleScanConfirm,
    handleScanShare,
    handleScanCancel,
    dialogProps,
  };
}
