"use client";

import { useCallback, useState } from "react";
import { useGroupPayment } from "@/conversations/ui/thread/use-group-payment";
import type { Me } from "@/people/domain/person";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import {
  GroupRegisterPaymentSheet,
  type GroupPaymentCounterparty,
  type GroupPaymentResult,
} from "@/settlements/ui/pay/group-register-payment-sheet";
import { GuestSettlementSheet } from "@/settlements/ui/pay/guest-settlement-sheet";

export interface PixCheckProps {
  mode: PaymentMode;
  me: Me;
  groupId: string;
  person: GroupPaymentCounterparty;
  guest: boolean;
  proofUrl: string;
  onRegistered: () => void;
  onClose: () => void;
}

/** The last look before the payment is stored: the person, the amount and the comprovante together. */
export function PixCheck({ guest, ...check }: PixCheckProps) {
  if (!guest) return <MemberCheck {...check} />;
  const { me, groupId, person, proofUrl, onRegistered, onClose } = check;
  return (
    <GuestSettlementSheet
      groupId={groupId}
      creditorId={me.id}
      guest={person}
      proof={{ url: proofUrl, me }}
      onRegistered={onRegistered}
      onClose={onClose}
    />
  );
}

function MemberCheck({ mode, me, groupId, person, proofUrl, onRegistered, onClose }: Omit<PixCheckProps, "guest">) {
  const [registeredCents, setRegisteredCents] = useState<number>();
  const finish = useCallback(
    (cents: number) => {
      setRegisteredCents(cents);
      onRegistered();
    },
    [onRegistered],
  );
  const { paymentStatus, paymentError, handleRegisterPayment } = useGroupPayment({
    groupId,
    me,
    onRegistered: useCallback(({ amountCents }: GroupPaymentResult) => finish(amountCents), [finish]),
  });
  return (
    <GroupRegisterPaymentSheet
      groupId={groupId}
      currentUser={me}
      counterparties={[person]}
      initialPayerIsSelf={mode === "pay"}
      proof={{ url: proofUrl, me }}
      registeredCents={registeredCents}
      status={paymentStatus}
      errorMessage={paymentError}
      onConfirm={(payment) => void handleRegisterPayment(payment)}
      onLanded={finish}
      onDismiss={onClose}
      onLeavePending={onClose}
    />
  );
}
