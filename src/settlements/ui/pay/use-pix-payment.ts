"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { endsAttempt } from "@/ledger/infrastructure/attempt-storage";
import { unansweredPayment } from "@/settlements/application/landed-payments";
import { pairDirection, type PaymentMode } from "@/settlements/domain/payment-pair";
import { currentSession } from "@/shared/backend/session";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { useLandedPayment } from "./use-landed-payment";
import type { PixCodeState } from "./use-pix-code";

/** What the screen showed when the payment was sent: the optimistic ledger already reads as settled. */
export interface SentPayment {
  cents: number;
  maxCents: number;
  pix: PixCodeState;
}

interface PixPaymentOptions {
  mode: PaymentMode;
  counterpartyId: string;
  groupId: string;
  billId: string | undefined;
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onClose: () => void;
  onSettlementComplete?: () => void;
}

export function usePixPayment({
  mode,
  counterpartyId,
  groupId,
  billId,
  onMarkPaid,
  onClose,
  onSettlementComplete,
}: PixPaymentOptions) {
  const meId = useAppStore((state) => state.me?.id);
  const pair = meId === undefined ? null : pairDirection(mode, meId, counterpartyId);
  const unanswered = () =>
    pair === null ? null : unansweredPayment({ groupId, fromId: pair.fromId, toUserId: pair.toId, billId });
  const [sending, setSending] = useState<SentPayment | null>(null);
  const [registeredCents, setRegisteredCents] = useState<number | null>(null);
  const [sentIds, setSentIds] = useState<readonly string[]>([]);
  const operationId = useRef<string | null>(null);
  const [unansweredAtOpen] = useState(unanswered);

  const finish = () => {
    try {
      onSettlementComplete?.();
    } finally {
      onClose();
    }
  };

  useLandedPayment((landed) => {
    if (landed.operationId === (operationId.current ?? unansweredAtOpen?.operationId)) finish();
  });

  const register = async (payment: SentPayment) => {
    if (payment.cents <= 0 || sending !== null || pair === null) return;
    const session = currentSession();
    const sentId = operationId.current ?? unanswered()?.operationId ?? crypto.randomUUID();
    operationId.current = sentId;
    setSentIds((ids) => (ids.includes(sentId) ? ids : [...ids, sentId]));
    setSending(payment);
    try {
      await onMarkPaid(payment.cents, sentId);
      haptics.success();
      setRegisteredCents(payment.cents);
    } catch (error) {
      if (!session.isCurrent()) return;
      if (endsAttempt(error)) operationId.current = null;
      if (error instanceof RequestError && error.code === "amount_exceeds_debt") {
        // The ledger moved under us; the mutation's rollback/refresh restores
        // the nets and the displayed amount re-derives from them. Just tell
        // the user to recheck — never surface the RPC error itself.
        toast("O valor mudou. Confira e tente de novo.");
        return;
      }
      toast.error(requestErrorMessage(error), { id: sentId });
      haptics.error();
    } finally {
      setSending(null);
    }
  };

  return { sending, registeredCents, sentIds, unansweredCents: unansweredAtOpen?.amountCents, register, finish };
}
