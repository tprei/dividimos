"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { firstNameOf } from "@/people/domain/display-name";
import type { BillScope } from "@/settlements/domain/bill-payment";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { haptics } from "@/shared/device/haptics";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import { preloadCelebration } from "@/shared/ui/celebration";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { preloadMiniature } from "@/shared/ui/miniature";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { rememberCopiedPix } from "./remember-copied-pix";
import { BillChanged, NothingPending, PaymentRegistered } from "./payment-outcome";
import { PixFormBody } from "./pix-form-body";
import { PixPayFooter } from "./pix-pay-footer";
import { usePixAmount } from "./use-pix-amount";
import { usePixCode } from "./use-pix-code";
import { usePixCopy } from "./use-pix-copy";
import { usePixPayment } from "./use-pix-payment";

export interface PixQrModalProps {
  open: boolean;
  onClose: () => void;
  recipientName: string;
  counterpartyId: string;
  counterpartyAvatarUrl?: string | null;
  /** Whose key the code carries: the counterparty when paying, the viewer when charging. */
  recipientUserId: string;
  groupId: string;
  mode?: PaymentMode;
  bill?: BillScope;
  /** The code was copied on an earlier visit, so only the confirmation is missing. */
  resume?: { cents?: number };
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onSettlementComplete?: () => void;
}

export function PixQrModal({ open, ...props }: PixQrModalProps) {
  return open ? <OpenPixQrModal {...props} /> : null;
}

function payableNow(
  { capCents, maxCents }: { capCents: number; maxCents: number },
  bill: BillScope | undefined,
  resumedCents: number | undefined,
): number {
  if (bill !== undefined) return Math.min(capCents, bill.cents);
  return resumedCents === undefined ? maxCents : Math.max(maxCents, Math.min(capCents, resumedCents));
}

function OpenPixQrModal({
  onClose,
  recipientName,
  counterpartyId,
  counterpartyAvatarUrl,
  recipientUserId,
  groupId,
  mode = "pay",
  bill,
  resume,
  onMarkPaid,
  onSettlementComplete,
}: Omit<PixQrModalProps, "open">) {
  const collecting = mode === "collect";
  if (!collecting) preloadCelebration("moeda");
  const { confirm, confirmation } = useConfirmation();
  const debt = usePixAmount({ mode, counterpartyId, groupId });
  const payableCents = payableNow(debt, bill, resume?.cents);

  const [requestedCents, setRequestedCents] = useState(resume?.cents ?? payableCents);
  const [amountValid, setAmountValid] = useState(true);
  const [view, setView] = useState<"amount" | "qr">(collecting ? "qr" : "amount");
  const { copy, copyCode, resetCopy } = usePixCopy(resume !== undefined);
  const { sending, registeredCents, register, finish } = usePixPayment({
    mode, counterpartyId, groupId, billId: bill?.expenseId, onMarkPaid, onClose, onSettlementComplete,
  });

  // Derived, never clamped into state: a debt that shrinks and grows back
  // while the dialog is open must not eat the amount the person chose.
  const liveCents = Math.min(requestedCents, payableCents);
  const live = usePixCode({ groupId, recipientUserId, amountCents: liveCents, forBill: bill !== undefined });
  const { cents, maxCents, pix } = sending ?? { cents: liveCents, maxCents: payableCents, pix: live.pix };

  const registered = registeredCents !== null;
  const idle = sending === null && !registered;
  const nothingPending = idle && debt.capCents === 0;
  const billChanged = idle && !nothingPending && bill?.cents === 0;
  const finished = registered || nothingPending || billChanged;
  const copied = copy === "copied" || copy === "just-copied";
  const hasDraft = !finished && !copied && cents !== maxCents;
  const failure = pix.status === "loading" || pix.status === "ready" ? null : pix;
  const showsQr = view === "qr" && failure === null;
  const busy = sending !== null;

  useEffect(() => {
    if (collecting) preloadMiniature("cofrinho");
  }, [collecting]);

  useEffect(() => {
    if (nothingPending) haptics.success();
  }, [nothingPending]);

  useUnsavedWarning(hasDraft);

  const changeAmount = (next: number) => {
    setRequestedCents(next);
    resetCopy();
  };

  const handleCopy = async () => {
    if (pix.status !== "ready") return;
    if ((await copyCode(pix.code)) && !collecting) {
      void rememberCopiedPix({ groupId, counterpartyId, cents, copiedAt: new Date().toISOString() });
    }
  };

  const closeWithChoice = async () => {
    if (!hasDraft || (await confirm(discardChoice("Descartar este pagamento?")))) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) void closeWithChoice();
      }}
      dismissable={!busy && !finished}
      modal
    >
      {confirmation}
      <DialogContent showCloseButton={!busy && !finished} initialFocus={false} className="overflow-hidden p-0">
        <AnimatePresence mode="wait" initial={false}>
          {registered ? (
            <PaymentRegistered key="registered" cents={registeredCents} name={recipientName} received={collecting} onClose={finish} />
          ) : nothingPending ? (
            <NothingPending key="settled" name={recipientName} reverseCents={debt.reverseCents} collecting={collecting} onClose={finish} />
          ) : billChanged ? (
            <BillChanged key="changed" name={recipientName} onClose={finish} />
          ) : (
            <motion.div key="form" exit={{ opacity: 0 }} className="flex min-h-0 flex-1 flex-col">
              <PixFormBody
                mode={mode}
                counterpartyId={counterpartyId}
                recipientName={recipientName}
                counterpartyAvatarUrl={counterpartyAvatarUrl}
                showsQr={showsQr}
                pix={pix}
                failure={failure}
                cents={cents}
                maxCents={maxCents}
                busy={busy}
                onChangeAmount={changeAmount}
                onValidityChange={setAmountValid}
                onRetry={live.retry}
              />
              <PixPayFooter
                collecting={collecting}
                otherName={firstNameOf(recipientName)}
                amountCents={cents}
                copy={copy}
                code={pix.status === "ready" ? pix.code : null}
                preparing={pix.status === "loading" && cents > 0}
                hasFailure={failure !== null}
                showsQr={showsQr}
                busy={busy}
                amountValid={amountValid}
                cannotRegister={busy || cents <= 0 || !amountValid || copy === "just-copied"}
                onToggleView={() => setView(showsQr ? "amount" : "qr")}
                onCopy={handleCopy}
                onRegister={() => void register({ cents, maxCents, pix })}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
