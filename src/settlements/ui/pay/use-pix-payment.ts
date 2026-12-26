"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { currentSession } from "@/shared/backend/session";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useLandedPayment } from "./use-landed-payment";
import type { PixCodeState } from "./use-pix-code";

/** What the screen showed when the payment was sent: the optimistic ledger already reads as settled. */
export interface SentPayment {
  cents: number;
  maxCents: number;
  pix: PixCodeState;
}

interface PixPaymentOptions {
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onClose: () => void;
  onSettlementComplete?: () => void;
}

export function usePixPayment({ onMarkPaid, onClose, onSettlementComplete }: PixPaymentOptions) {
  const [sending, setSending] = useState<SentPayment | null>(null);
  const [registeredCents, setRegisteredCents] = useState<number | null>(null);
  const operationId = useRef(crypto.randomUUID());

  const finish = () => {
    try {
      onSettlementComplete?.();
    } finally {
      onClose();
    }
  };

  useLandedPayment((landed) => {
    if (landed.operationId === operationId.current) finish();
  });

  const register = async (payment: SentPayment) => {
    if (payment.cents <= 0 || sending !== null) return;
    const session = currentSession();
    setSending(payment);
    try {
      await onMarkPaid(payment.cents, operationId.current);
      haptics.success();
      setRegisteredCents(payment.cents);
    } catch (error) {
      if (!session.isCurrent()) return;
      if (error instanceof RequestError && error.code === "fact_rejected") operationId.current = crypto.randomUUID();
      if (error instanceof RequestError && error.code === "amount_exceeds_debt") {
        // The ledger moved under us; the mutation's rollback/refresh restores
        // the nets and the displayed amount re-derives from them. Just tell
        // the user to recheck — never surface the RPC error itself.
        toast("O valor mudou. Confira e tente de novo.");
        return;
      }
      toast.error(requestErrorMessage(error), { id: operationId.current });
      haptics.error();
    } finally {
      setSending(null);
    }
  };

  return { sending, registeredCents, register, finish };
}
