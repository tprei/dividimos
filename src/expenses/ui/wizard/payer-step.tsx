"use client";

import { GUEST_PAYER_NOTICE } from "@/expenses/ui/wizard/payer-copy";
import { PayerMultiPanel } from "@/expenses/ui/wizard/payer-multi-panel";
import { PayerSinglePicker } from "@/expenses/ui/wizard/payer-single-picker";
import { usePayerStep } from "@/expenses/ui/wizard/use-payer-step";

/**
 * Minimal participant identity the payer step renders; both bill profiles and
 * room participants satisfy it. The handle is optional because room guests
 * have none.
 */
export interface PayerStepParticipant {
  id: string;
  name: string;
  handle?: string | null;
  avatarUrl?: string | null;
}

interface PayerStepProps {
  participants: readonly PayerStepParticipant[];
  payers: { userId: string; amountCents: number }[];
  grandTotal: number;
  onSetPayerFull: (userId: string) => void;
  onSplitPaymentEqually: (userIds: string[]) => void;
  onSetPayerAmount: (userId: string, amountCents: number) => void;
  onRemovePayerEntry: (userId: string) => void;
  hasGuests?: boolean;
  onValidityChange?: (valid: boolean) => void;
}

export function PayerStep({
  participants,
  payers,
  grandTotal,
  onSetPayerFull,
  onSplitPaymentEqually,
  onSetPayerAmount,
  onRemovePayerEntry,
  hasGuests,
  onValidityChange,
}: PayerStepProps) {
  const payment = usePayerStep({
    participants,
    payers,
    grandTotal,
    onSplitPaymentEqually,
    onSetPayerAmount,
    onRemovePayerEntry,
    onValidityChange,
  });

  return (
    <div className="space-y-4">
      {hasGuests && (
        <p className="text-xs text-muted-foreground">{GUEST_PAYER_NOTICE}</p>
      )}

      {!payment.multiMode ? (
        <PayerSinglePicker
          participants={participants}
          payers={payers}
          grandTotal={grandTotal}
          payerMap={payment.payerMap}
          onSetPayerFull={onSetPayerFull}
          onChooseMultiplePayers={() => {
            payment.setMultiMode(true);
          }}
        />
      ) : (
        <PayerMultiPanel
          participants={participants}
          grandTotal={grandTotal}
          payment={payment}
          onSetPayerFull={onSetPayerFull}
        />
      )}
    </div>
  );
}
