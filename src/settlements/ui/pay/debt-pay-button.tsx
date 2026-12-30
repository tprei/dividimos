"use client";

import type { DebtRow } from "@/groups/domain/debts";
import { payableDebts, useDebtPayment } from "@/settlements/ui/pay/use-debt-payment";
import { formatBRL } from "@/shared/kernel/cents";
import { PillButton } from "@/shared/ui/pill-button";

export interface DebtPayButtonProps {
  meId: string;
  /** What the viewer has open in one chat. Guests and people who left are skipped. */
  debts: readonly DebtRow[];
  /** The balance is known. Without it no payment can start, but one already open stays. */
  ready: boolean;
}

/** Pagar or Cobrar beside a chat's balance. */
export function DebtPayButton({ meId, debts, ready }: DebtPayButtonProps) {
  const payable = payableDebts(debts);
  const owes = payable[0]?.direction === "owes";
  const payment = useDebtPayment({
    meId,
    debts,
    ready,
    by: "person",
    title: owes ? "Pagar pra quem?" : "Cobrar de quem?",
  });
  const totalCents = payable.reduce((sum, debt) => sum + debt.amountCents, 0);
  const action = owes ? "Pagar" : "Cobrar";

  return (
    <>
      {payment.available && (
        <PillButton
          tone="primary"
          aria-label={`${action} ${formatBRL(totalCents)}`}
          onClick={(event) => payment.start(event.currentTarget)}
        >
          {action}
        </PillButton>
      )}
      {payment.surfaces}
    </>
  );
}
