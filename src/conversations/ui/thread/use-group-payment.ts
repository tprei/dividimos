"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import {
  attemptIdFor,
  attemptScope,
  beginAttempt,
  endsAttempt,
  forgetAttemptId,
} from "@/ledger/infrastructure/attempt-storage";
import type { Me } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { unansweredPayment } from "@/settlements/application/landed-payments";
import { recordSettlement } from "@/settlements/application/save-payment";
import type { GroupPaymentResult, GroupPaymentStatus } from "@/settlements/ui/pay/group-register-payment-sheet";
import { useLandedPayment } from "@/settlements/ui/pay/use-landed-payment";

/** Call when the sheet opens, so what it sends is a new payment unless the last one is still unanswered. */
export function beginGroupPayment(meId: string, groupId: string): void {
  beginAttempt("group-payment", attemptScope(meId, groupId));
}

interface GroupPaymentOptions {
  groupId: string;
  me: Me | null;
  /** For a screen that says it itself, in place of the message at the top. */
  onRegistered?: (payment: GroupPaymentResult) => void;
}

export function useGroupPayment({ groupId, me, onRegistered }: GroupPaymentOptions) {
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<GroupPaymentStatus>("idle");
  const [paymentError, setPaymentError] = useState<string | undefined>(undefined);
  const paymentScope = me ? attemptScope(me.id, groupId) : null;
  const openPayment = useCallback(() => {
    if (paymentStatus === "confirming") return;
    if (me) beginGroupPayment(me.id, groupId);
    setPaymentStatus("idle");
    setPaymentError(undefined);
    setPaymentOpen(true);
  }, [me, groupId, paymentStatus, setPaymentError, setPaymentOpen, setPaymentStatus]);
  useLandedPayment(({ operationId }) => {
    if (paymentScope === null || !forgetAttemptId("group-payment", paymentScope, operationId)) return;
    setPaymentStatus("idle");
    setPaymentError(undefined);
  });
  const handleRegisterPayment = useCallback(
    async (result: GroupPaymentResult) => {
      if (!me || paymentScope === null) return;
      const fromId = result.payerIsSelf ? me.id : result.counterpartyId;
      const toUserId = result.payerIsSelf ? result.counterpartyId : me.id;
      // The amount stays out: the sheet lowers it when a lost payment shows up in the debt, and that retry must not become a second payment.
      const operationId =
        unansweredPayment({ groupId, fromId, toUserId })?.operationId ??
        attemptIdFor("group-payment", paymentScope, `${fromId}|${toUserId}`);
      setPaymentStatus("confirming");
      setPaymentError(undefined);
      try {
        await recordSettlement({
          operationId,
          groupId,
          from: { kind: "user", id: fromId },
          toUserId,
          amountCents: result.amountCents,
          allowOverpay: result.allowOverpay,
        });
        forgetAttemptId("group-payment", paymentScope, operationId);
        setPaymentOpen(false);
        setPaymentStatus("idle");
        haptics.success();
        if (onRegistered) onRegistered(result);
        else toast.success("Pagamento registrado");
      } catch (error) {
        if (endsAttempt(error)) forgetAttemptId("group-payment", paymentScope, operationId);
        setPaymentStatus("error");
        setPaymentError(requestErrorMessage(error));
      }
    },
    [groupId, me, paymentScope, onRegistered, setPaymentStatus, setPaymentError, setPaymentOpen],
  );
  return {
    paymentOpen,
    setPaymentOpen,
    paymentStatus,
    paymentError,
    openPayment,
    handleRegisterPayment,
  };
}
