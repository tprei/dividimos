"use client";

import { motion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AiConsentDialog } from "@/expenses/ui/consent/ai-consent-dialog";
import { useAiConsentGate } from "@/expenses/ui/consent/use-ai-consent-gate";
import { BillTypeSelector } from "@/expenses/ui/wizard/bill-type-selector";
import { ReceiptScanner } from "@/expenses/ui/receipt/receipt-scanner";
import { ScanSkeletonLoader } from "@/expenses/ui/receipt/scan-skeleton-loader";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { VoiceExpenseButton } from "@/expenses/ui/voice/voice-expense-button";
import { VoiceBillReview, type ResolvedParticipant } from "@/expenses/ui/voice/voice-bill-review";
import { Button } from "@/shared/ui/button";
import { processReceiptScan } from "@/expenses/application/scan-receipt";
import type { ReceiptOcrResult } from "@/expenses/server/read-receipt";
import type { ItemDivisionParticipant } from "@/expenses/ui/division/item-division-editor";
import type { VoiceExpenseResult } from "@/expenses/server/parse-spoken-expense";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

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
  onReviewSubmit: (result: ReceiptOcrResult, occurredOn: string) => void;
  onScanShare: (
    result: ReceiptOcrResult,
    occurredOn: string,
    splitModes: readonly AssignmentItemSplitMode[],
  ) => void;
  scanSharePending?: boolean;
  scanShareError?: string | null;
  scanInGroup?: boolean;
  scanInConversation?: boolean;
  onVoiceConfirm: (result: VoiceExpenseResult, resolvedParticipants: ResolvedParticipant[]) => void;
  onReviewingChange: (reviewing: boolean) => void;
  onManageParticipants: () => void;
}

interface ScanAttempt {
  accountId: string | null;
  accountEpoch: number;
  controller: AbortController;
}


export function TypeStep({
  people,
  me,
  voiceInGroup = false,
  occurredOn,
  participants,
  accountId,
  reviewClearSignal = 0,
  onTypeSelect,
  onReviewSubmit,
  onScanShare,
  scanSharePending = false,
  scanShareError,
  scanInGroup = false,
  scanInConversation = false,
  onVoiceConfirm,
  onReviewingChange,
  onManageParticipants,
}: TypeStepProps) {
  const searchParams = useSearchParams();
  const { requestConsent, dialogProps } = useAiConsentGate();

  const [showScanner, setShowScanner] = useState(false);
  const [scanProcessing, setScanProcessing] = useState(false);
  const [scanProcessingPhoto, setScanProcessingPhoto] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ReceiptOcrResult | null>(null);
  const [showVoiceInput, setShowVoiceInput] = useState(false);
  const [voiceResult, setVoiceResult] = useState<VoiceExpenseResult | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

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
  }, [accountChanged, resetScanState]);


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
      const result = await processReceiptScan(file, attempt.controller.signal);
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


  const handleScanConfirm = useCallback((result: ReceiptOcrResult, occurredOn: string) => {
    onReviewSubmit(result, occurredOn);
  }, [onReviewSubmit]);

  const handleScanShare = useCallback(
    (
      result: ReceiptOcrResult,
      occurredOn: string,
      splitModes: readonly AssignmentItemSplitMode[],
    ) => {
      onScanShare(result, occurredOn, splitModes);
    },
    [onScanShare],
  );

  const handleScanCancel = useCallback(() => {
    setScanResult(null);
  }, []);

  const handleVoiceResult = useCallback((result: VoiceExpenseResult) => {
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

  if (scanResult) {
    return (
      <>
        <ScannedItemsReview
          result={scanResult}
          participants={participants}
          initialOccurredOn={occurredOn}
          onConfirm={handleScanConfirm}
          onShare={handleScanShare}
          sharePending={scanSharePending}
          shareError={scanShareError}
          inGroup={scanInGroup}
          inConversation={scanInConversation}
          onCancel={handleScanCancel}
          onManageParticipants={onManageParticipants}
        />
        <AiConsentDialog {...dialogProps} />
      </>
    );
  }

  if (scanProcessingPhoto) {
    return (
      <>
        <ScanSkeletonLoader />
        <AiConsentDialog {...dialogProps} />
      </>
    );
  }

  if (showScanner) {
    return (
      <div className="space-y-3">
        <ReceiptScanner
          onProcess={handleScanProcess}
          onBack={() => {
            resetScanState();
            setShowScanner(false);
          }}
          processing={scanProcessing}
        />
        {scanError && (
          <motion.p
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center text-sm text-destructive"
          >
            {scanError}
          </motion.p>
        )}
        <AiConsentDialog {...dialogProps} />
      </div>
    );
  }

  if (showVoiceInput) {
    return (
      <div className="space-y-4">
        <VoiceExpenseButton
          preview
          members={voiceInGroup ? people.map((m) => ({ handle: m.handle, name: m.name })) : []}
          onResult={handleVoiceResult}
          onError={handleVoiceError}
          onRecordStart={handleVoiceRecordStart}
          review={voiceResult && me ? (
            <VoiceBillReview
              result={voiceResult}
              me={me}
              people={people}
              inGroup={voiceInGroup}
              onConfirm={onVoiceConfirm}
              onCancel={handleVoiceCancel}
            />
          ) : undefined}
        />
        {!voiceResult && voiceError && (
          <motion.p
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="text-center text-sm text-destructive-text"
          >
            {voiceError}
          </motion.p>
        )}
        {!voiceResult && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => { setShowVoiceInput(false); setVoiceError(null); }}
          >
            Voltar
          </Button>
        )}
        <AiConsentDialog {...dialogProps} />
      </div>
    );
  }

  return (
    <>
      <BillTypeSelector
        onSelect={onTypeSelect}
        onScanReceipt={openScanner}
        onVoiceExpense={() => setShowVoiceInput(true)}
      />
      <AiConsentDialog {...dialogProps} />
    </>
  );
}
