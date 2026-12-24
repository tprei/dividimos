"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import type { PixSession } from "./use-pix-session";

type TimerId = number | NodeJS.Timeout;

interface PixPaymentOptions {
  session: PixSession;
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onClose: () => void;
  onSettlementComplete?: () => void;
}

export function usePixPayment({ session, onMarkPaid, onClose, onSettlementComplete }: PixPaymentOptions) {
  const { isValidAmount, paymentCents, isSettling, setIsSettling, setShowSuccess, setSettledAmountCents } = session;
  const autoCloseRef = useRef<TimerId | undefined>(undefined);
  const settleKey = useRef(crypto.randomUUID());

  useEffect(() => {
    return () => {
      clearTimeout(autoCloseRef.current);
    };
  }, []);

  const handleSuccessClose = () => {
    if (autoCloseRef.current) {
      clearTimeout(autoCloseRef.current);
    }
    setShowSuccess(false);
    setIsSettling(false);
    try {
      onSettlementComplete?.();
    } finally {
      onClose();
    }
  };

  const handlePayment = async () => {
    if (!isValidAmount || isSettling) return;
    const requested = paymentCents;
    setIsSettling(true);
    try {
      await onMarkPaid(requested, settleKey.current);
      settleKey.current = crypto.randomUUID();
      setSettledAmountCents(requested);
      haptics.success();
      setShowSuccess(true);
      autoCloseRef.current = window.setTimeout(() => {
        handleSuccessClose();
      }, 2500);
    } catch (error) {
      if (error instanceof RequestError && error.code === "fact_rejected") settleKey.current = crypto.randomUUID();
      setIsSettling(false);
      if (error instanceof RequestError && error.code === "amount_exceeds_debt") {
        // The ledger moved under us; the mutation's rollback/refresh restores
        // the nets and the displayed amount re-derives from them. Just tell
        // the user to recheck — never surface the RPC error itself.
        toast("O valor mudou. Confira e tente de novo.");
        return;
      }
      toast.error(requestErrorMessage(error));
      haptics.error();
    }
  };

  return { handlePayment, handleSuccessClose };
}
