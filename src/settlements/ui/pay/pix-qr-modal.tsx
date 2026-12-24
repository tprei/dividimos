"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { preloadCelebration } from "@/shared/ui/celebration";
import { popIn } from "@/shared/ui/animations";
import { SuccessPanel } from "@/settlements/ui/success-panel";
import { PixFormBody } from "./pix-form-body";
import { PixPayFooter } from "./pix-pay-footer";
import { PixSettledView } from "./pix-settled-view";
import { PixSuccessView } from "./pix-success-view";
import { usePixAmount } from "./use-pix-amount";
import { usePixCopy } from "./use-pix-copy";
import { usePixPayment } from "./use-pix-payment";
import { usePixQrCode } from "./use-pix-qr-code";
import { usePixSession } from "./use-pix-session";

interface PixQrModalBaseProps {
  open: boolean;
  onClose: () => void;
  recipientName: string;
  counterpartyId: string;
  counterpartyAvatarUrl?: string | null;
  mode?: "pay" | "collect";
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onSettlementComplete?: () => void;
}

export type PixQrModalProps = PixQrModalBaseProps & { recipientUserId: string; groupId: string };

export function PixQrModal({
  open,
  onClose,
  recipientName,
  counterpartyId,
  counterpartyAvatarUrl,
  recipientUserId,
  groupId,
  mode = "pay",
  onMarkPaid,
  onSettlementComplete,
}: PixQrModalProps) {
  if (open) preloadCelebration("moeda");
  const { confirm, confirmation } = useConfirmation();
  const { capCents, reverseCapCents, maxCents } = usePixAmount({ mode, counterpartyId, groupId });
  const session = usePixSession({ open, capCents, maxCents });
  const { handlePayment, handleSuccessClose } = usePixPayment({ session, onMarkPaid, onClose, onSettlementComplete });
  const qr = usePixQrCode({
    open,
    recipientUserId,
    groupId,
    qrAmountCents: session.qrAmountCents,
    setCopyFailed: session.setCopyFailed,
  });
  const { handleCopy } = usePixCopy({
    copiaECola: qr.copiaECola,
    setCopied: session.setCopied,
    setCopyFailed: session.setCopyFailed,
  });
  const { counterpartySettled, isSettling, showSuccess, paymentCents, settledAmountCents, isValidAmount, copied, copyFailed } = session;

  const closeWithChoice = async () => {
    if (counterpartySettled || paymentCents === maxCents || (await confirm(discardChoice("Descartar este pagamento?")))) onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) void closeWithChoice();
      }}
      dismissable={!isSettling && !showSuccess && !counterpartySettled}
      modal
    >
      {confirmation}
      <DialogContent
        showCloseButton={!isSettling && !showSuccess && !counterpartySettled}
        initialFocus={false}
        className="sm:max-w-md bg-card p-0 overflow-hidden"
      >
        <AnimatePresence mode="wait">
          {showSuccess ? (
            <SuccessPanel
              key="success"
              variants={popIn}
              onClose={handleSuccessClose}
              className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 py-4"
            >
              <PixSuccessView
                mode={mode}
                recipientName={recipientName}
                settledAmountCents={settledAmountCents}
                onClose={handleSuccessClose}
              />
            </SuccessPanel>
          ) : counterpartySettled ? (
            <motion.div
              key="settled-elsewhere"
              variants={popIn} initial="hidden" animate="visible" exit="exit"
              className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 py-4"
            >
              <PixSettledView
                mode={mode}
                recipientName={recipientName}
                reverseCapCents={reverseCapCents}
                onClose={handleSuccessClose}
              />
            </motion.div>
          ) : (
            <motion.div
              key="form"
              initial={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <PixFormBody
                mode={mode}
                counterpartyId={counterpartyId}
                recipientName={recipientName}
                counterpartyAvatarUrl={counterpartyAvatarUrl}
                session={session}
                qr={qr}
              />
              <PixPayFooter
                mode={mode}
                copiaECola={qr.copiaECola}
                copied={copied}
                copyFailed={copyFailed}
                isSettling={isSettling}
                isValidAmount={isValidAmount}
                onCopy={handleCopy}
                onPay={handlePayment}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
