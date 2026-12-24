"use client";

import { motion } from "framer-motion";
import { AiConsentDialog } from "@/expenses/ui/consent/ai-consent-dialog";
import { ExpenseTypeSelector } from "@/expenses/ui/wizard/expense-type-selector";
import { ReceiptScanner } from "@/expenses/ui/receipt/receipt-scanner";
import { ScanSkeletonLoader } from "@/expenses/ui/receipt/scan-skeleton-loader";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { VoiceExpenseButton } from "@/expenses/ui/voice/voice-expense-button";
import { VoiceReview } from "@/expenses/ui/voice/voice-review";
import { Button } from "@/shared/ui/button";
import type { TypeStepState } from "./use-type-step";

export function TypeStepScanReview({ step }: { step: TypeStepState }) {
  const {
    scanResult,
    participants,
    occurredOn,
    handleScanConfirm,
    handleScanShare,
    scanSharePending,
    scanShareError,
    scanInGroup,
    scanInConversation,
    handleScanCancel,
    onManageParticipants,
    dialogProps,
  } = step;
  if (!scanResult) return null;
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

export function TypeStepScanProcessing({ step }: { step: TypeStepState }) {
  const { dialogProps } = step;
  return (
    <>
      <ScanSkeletonLoader />
      <AiConsentDialog {...dialogProps} />
    </>
  );
}

export function TypeStepScanner({ step }: { step: TypeStepState }) {
  const { scanProcessing, scanError, handleScanProcess, resetScanState, setShowScanner, dialogProps } = step;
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

export function TypeStepVoice({ step }: { step: TypeStepState }) {
  const {
    people,
    me,
    voiceInGroup,
    voiceResult,
    voiceError,
    setShowVoiceInput,
    setVoiceError,
    handleVoiceResult,
    handleVoiceRecordStart,
    handleVoiceError,
    handleVoiceCancel,
    onVoiceConfirm,
    dialogProps,
  } = step;
  return (
    <div className="space-y-4">
      <VoiceExpenseButton
        preview
        members={voiceInGroup ? people.map((m) => ({ handle: m.handle, name: m.name })) : []}
        onResult={handleVoiceResult}
        onError={handleVoiceError}
        onRecordStart={handleVoiceRecordStart}
        review={voiceResult && me ? (
          <VoiceReview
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

export function TypeStepDefault({ step }: { step: TypeStepState }) {
  const { onTypeSelect, openScanner, setShowVoiceInput, dialogProps } = step;
  return (
    <>
      <ExpenseTypeSelector
        onSelect={onTypeSelect}
        onScanReceipt={openScanner}
        onVoiceExpense={() => setShowVoiceInput(true)}
      />
      <AiConsentDialog {...dialogProps} />
    </>
  );
}
