"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { selectMoneyRead } from "@/groups/application/money-read";
import { firstNameOf } from "@/people/domain/display-name";
import type { BillScope } from "@/settlements/domain/bill-payment";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { haptics } from "@/shared/device/haptics";
import { isPhone } from "@/shared/device/phone";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import { preloadCelebration } from "@/shared/ui/celebration";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { preloadMiniature } from "@/shared/ui/miniature";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { useAppStore } from "@/store/app-store";
import { rememberCopiedPix } from "./remember-copied-pix";
import { BillChanged, NothingPending, PaymentRegistered } from "./payment-outcome";
import { PixFormBody } from "./pix-form-body";
import { PixPayFooter } from "./pix-pay-footer";
import { useBankOpening } from "./use-bank-opening";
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
  /** The bill on screen is not the ledger's current version of it, so nothing can be sent. */
  held?: boolean;
  /** The code was copied on an earlier visit, so only the confirmation is missing. */
  resume?: { cents?: number };
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onSettlementComplete?: () => void;
}

export function PixQrModal({ open, ...props }: PixQrModalProps) {
  return open ? <OpenPixQrModal {...props} /> : null;
}

/** `ownCents`: what this dialog's own payments count for in the bill and the balance on screen. */
function payableNow(
  { capCents, maxCents }: { capCents: number; maxCents: number },
  bill: BillScope | undefined,
  ownCents: number,
  startedCents: number | undefined,
): number {
  if (bill !== undefined) return Math.min(capCents, bill.cents) + ownCents;
  return startedCents === undefined ? maxCents : Math.max(maxCents, Math.min(capCents, startedCents));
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
  held = false,
  resume,
  onMarkPaid,
  onSettlementComplete,
}: Omit<PixQrModalProps, "open">) {
  const collecting = mode === "collect";
  if (!collecting) preloadCelebration("moeda");
  const { confirm, confirmation } = useConfirmation();
  const debt = usePixAmount({ mode, counterpartyId, groupId });
  const { sending, registeredCents, sentIds, unansweredCents, register, finish } = usePixPayment({
    mode,
    counterpartyId,
    groupId,
    billId: bill?.expenseId,
    onMarkPaid,
    onClose,
    onSettlementComplete,
  });
  const ownCents = bill?.counted.reduce((sum, { id, cents }) => (sentIds.includes(id) ? sum + cents : sum), 0) ?? 0;
  // A payment sent before without an answer starts as it was sent, and only then one whose code was copied.
  const startedCents = unansweredCents ?? resume?.cents;
  const payableCents = payableNow(debt, bill, ownCents, startedCents);
  const moneyUnread = useAppStore((state) => bill !== undefined && selectMoneyRead(state, groupId) !== "ready");
  const blocked = held || moneyUnread;

  const [requestedCents, setRequestedCents] = useState(startedCents ?? payableCents);
  const [amountValid, setAmountValid] = useState(true);
  const [openedBillCents] = useState(bill?.copiedCents ?? bill?.cents);
  const [view, setView] = useState<"amount" | "qr">(collecting ? "qr" : "amount");
  const { bankOpening, resetOpened } = useBankOpening(useAppStore((state) => state.me?.id));

  // Derived, never clamped into state: a debt that shrinks and grows back
  // while the dialog is open must not eat the amount the person chose.
  const registered = registeredCents !== null;
  const idle = sending === null && !registered;
  // A payment of ours that is counted but unanswered is retried as it was sent.
  const unresolvedCents = idle ? ownCents : 0;
  const liveCents = unresolvedCents > 0 ? unresolvedCents : Math.min(requestedCents, payableCents);
  const live = usePixCode({
    groupId,
    recipientUserId,
    amountCents: blocked ? 0 : liveCents,
    forBill: bill !== undefined,
  });
  const { cents, maxCents, pix } = sending ?? { cents: liveCents, maxCents: payableCents, pix: live.pix };
  const code = pix.status === "ready" ? pix.code : null;
  const { copy, copiedEarlier, copyCode, resetCopy } = usePixCopy(resume, { code, cents });

  const billChanged = idle && bill !== undefined && bill.cents + ownCents < (openedBillCents ?? 0);
  const nothingPending = idle && !blocked && !billChanged && debt.capCents + ownCents === 0;
  const finished = registered || nothingPending || billChanged;
  const copied = copy === "copied" || copy === "just-copied";
  const hasDraft = !finished && !copied && cents !== maxCents && cents !== unansweredCents;
  const failure = pix.status === "loading" || pix.status === "ready" ? null : pix;
  const showsQr = view === "qr" && failure === null;
  const busy = sending !== null;
  // The form stays clickable while it fades out, with the handlers of its last render.
  const outcomeShown = useRef(finished);
  useLayoutEffect(() => {
    outcomeShown.current = finished;
  }, [finished]);

  useEffect(() => {
    if (collecting) preloadMiniature("cofrinho");
  }, [collecting]);

  useEffect(() => {
    if (nothingPending) haptics.success();
  }, [nothingPending]);

  useUnsavedWarning(hasDraft);

  const changeValidity = (valid: boolean) => {
    setAmountValid(valid);
    // The QR code would take the place of a text that still has to be fixed.
    if (!valid) setView("amount");
  };

  const changeAmount = (next: number) => {
    setRequestedCents(next);
    resetCopy();
  };

  const handleCopy = async () => {
    if (outcomeShown.current || code === null) return;
    resetOpened();
    const reached = await copyCode(code, cents);
    // The payment can be registered while the phone is still copying, and then there is nothing left to ask.
    if (reached && !collecting && !outcomeShown.current) {
      void rememberCopiedPix({
        groupId,
        counterpartyId,
        cents,
        copiedAt: new Date().toISOString(),
        billExpenseId: bill?.expenseId,
        countedIds: bill?.counted.map(({ id }) => id),
      });
    }
  };

  const handleRegister = () => {
    if (!outcomeShown.current) void register({ cents, maxCents, pix });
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
            <PaymentRegistered
              key="registered"
              cents={registeredCents}
              name={recipientName}
              received={collecting}
              onClose={finish}
            />
          ) : billChanged ? (
            <BillChanged key="changed" name={recipientName} onClose={finish} />
          ) : nothingPending ? (
            <NothingPending
              key="settled"
              name={recipientName}
              reverseCents={debt.reverseCents}
              collecting={collecting}
              onClose={finish}
            />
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
                amountLocked={busy || unresolvedCents > 0}
                onChangeAmount={changeAmount}
                onValidityChange={changeValidity}
                onRetry={live.retry}
              />
              <PixPayFooter
                collecting={collecting}
                otherName={firstNameOf(recipientName)}
                amountCents={cents}
                copy={copy}
                code={code}
                preparing={pix.status === "loading" && cents > 0}
                hasFailure={failure !== null}
                showsQr={showsQr}
                busy={busy}
                amountValid={amountValid}
                cannotRegister={busy || blocked || cents <= 0 || !amountValid || copy === "just-copied"}
                copiedEarlier={copiedEarlier}
                bankOpening={collecting || !isPhone() ? null : bankOpening}
                onToggleView={() => setView(showsQr ? "amount" : "qr")}
                onCopy={handleCopy}
                onRegister={handleRegister}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
