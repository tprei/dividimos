"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useAiConsentGate } from "@/expenses/ui/consent/use-ai-consent-gate";
import { scanFailure, scanReceipt, type ScanFailure } from "@/expenses/application/scan-receipt";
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
  | "accountId"
  | "reviewClearSignal"
  | "opensScanner"
  | "onScannerOpened"
  | "onScanningChange"
  | "onTypeItems"
  | "onReviewSubmit"
  | "onScanShare"
> & {
  setVoiceResult: Dispatch<SetStateAction<SpokenExpense | null>>;
  setShowVoiceInput: Dispatch<SetStateAction<boolean>>;
  setVoiceError: Dispatch<SetStateAction<string | null>>;
};

export function useTypeStepScan({
  accountId,
  reviewClearSignal = 0,
  opensScanner = false,
  onScannerOpened,
  onScanningChange,
  onTypeItems,
  onReviewSubmit,
  onScanShare,
  setVoiceResult,
  setShowVoiceInput,
  setVoiceError,
}: TypeStepScanInput) {
  const { requestConsent, dialogProps } = useAiConsentGate();

  const [showScanner, setShowScanner] = useState(false);
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<ScanFailure | null>(null);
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
    setReading(false);
    setFailure(null);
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

  const openedRef = useRef(false);
  useEffect(() => {
    if (openedRef.current || !opensScanner || accountId === null) return;
    openedRef.current = true;
    onScannerOpened?.();
    requestConsent(() => setShowScanner(true));
  }, [opensScanner, onScannerOpened, accountId, requestConsent]);

  const openScanner = useCallback(() => {
    requestConsent(() => setShowScanner(true));
  }, [requestConsent]);

  const scanning = showScanner || scanResult !== null;
  useLayoutEffect(() => {
    onScanningChange(scanning);
    return () => onScanningChange(false);
  }, [scanning, onScanningChange]);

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
    setReading(true);
    setFailure(null);
    try {
      const result = await scanReceipt(file, attempt.controller.signal);
      if (!isCurrentAttempt(attempt)) return;
      setScanResult(result);
      setShowScanner(false);
    } catch (err) {
      if (!isCurrentAttempt(attempt)) return;
      setFailure(scanFailure(err));
    } finally {
      if (isCurrentAttempt(attempt)) setReading(false);
    }
  }, [isCurrentAttempt]);

  const closeScanner = useCallback(() => {
    resetScanState();
    setShowScanner(false);
  }, [resetScanState]);

  const typeItems = useCallback(() => {
    closeScanner();
    onTypeItems();
  }, [closeScanner, onTypeItems]);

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
    reading,
    failure,
    scanResult,
    closeScanner,
    typeItems,
    openScanner,
    resetScanState,
    handleScanProcess,
    handleScanConfirm,
    handleScanShare,
    handleScanCancel,
    dialogProps,
  };
}
