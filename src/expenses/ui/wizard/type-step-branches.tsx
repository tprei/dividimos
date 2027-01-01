"use client";

import { motion } from "framer-motion";
import { AiConsentDialog } from "@/expenses/ui/consent/ai-consent-dialog";
import { ReceiptScanner } from "@/expenses/ui/receipt/receipt-scanner";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { VoiceExpenseButton } from "@/expenses/ui/voice/voice-expense-button";
import { VoiceReview } from "@/expenses/ui/voice/voice-review";
import { Button } from "@/shared/ui/button";
import type { TypeStepState } from "./use-type-step";

export function TypeStepScanReview({ step }: { step: TypeStepState }) {
  const {
    scanResult,
    occurredOn,
    handleScanConfirm,
    handleScanShare,
    scanShareLabel,
    scanSharePending,
    scanShareError,
    handleScanCancel,
    dialogProps,
  } = step;
  if (!scanResult) return null;
  return (
    <>
      <ScannedItemsReview
        result={scanResult}
        initialOccurredOn={occurredOn}
        onConfirm={handleScanConfirm}
        onShare={handleScanShare}
        shareLabel={scanShareLabel}
        sharePending={scanSharePending}
        shareError={scanShareError}
        onCancel={handleScanCancel}
      />
      <AiConsentDialog {...dialogProps} />
    </>
  );
}

export function TypeStepScanner({ step }: { step: TypeStepState }) {
  const { startingPhoto, reading, failure, handleScanProcess, resetScanState, typeItems, leaveScanner, dialogProps } =
    step;
  return (
    <>
      <ReceiptScanner
        startingPhoto={startingPhoto}
        reading={reading}
        failure={failure}
        onProcess={handleScanProcess}
        onReset={resetScanState}
        onTypeItems={typeItems}
        onBack={leaveScanner}
      />
      <AiConsentDialog {...dialogProps} />
    </>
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
        members={
          voiceInGroup
            ? people.filter(({ guestLabel }) => guestLabel === undefined).map(({ handle, name }) => ({ handle, name }))
            : []
        }
        onResult={handleVoiceResult}
        onError={handleVoiceError}
        onRecordStart={handleVoiceRecordStart}
        review={
          voiceResult && me ? (
            <VoiceReview
              result={voiceResult}
              me={me}
              people={people}
              inGroup={voiceInGroup}
              onConfirm={onVoiceConfirm}
              onCancel={handleVoiceCancel}
            />
          ) : undefined
        }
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
          onClick={() => {
            setShowVoiceInput(false);
            setVoiceError(null);
          }}
        >
          Voltar
        </Button>
      )}
      <AiConsentDialog {...dialogProps} />
    </div>
  );
}

export function TypeStepDefault({ step }: { step: TypeStepState }) {
  const { children, openScanner, setShowVoiceInput, dialogProps } = step;
  return (
    <>
      {children({ onScanReceipt: openScanner, onVoiceExpense: () => setShowVoiceInput(true) })}
      <AiConsentDialog {...dialogProps} />
    </>
  );
}
