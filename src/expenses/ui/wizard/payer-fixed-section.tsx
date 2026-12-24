"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Users } from "lucide-react";
import type { usePayerStep } from "@/expenses/ui/wizard/use-payer-step";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PayerFixedRow } from "@/expenses/ui/wizard/payer-fixed-row";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

interface PayerFixedSectionProps {
  participants: readonly PayerStepParticipant[];
  grandTotal: number;
  payment: ReturnType<typeof usePayerStep>;
}

export function PayerFixedSection({ participants, grandTotal, payment }: PayerFixedSectionProps) {
  const { payerMap, localAmounts, remaining, totalPaid } = payment;
  return (
    <div className="space-y-3">
      {participants.map((user) => (
        <PayerFixedRow
          key={user.id}
          user={user}
          participants={participants}
          payerMap={payerMap}
          localAmounts={localAmounts}
          grandTotal={grandTotal}
          remaining={remaining}
          onFillRemaining={payment.handleFillRemaining}
          onAmountChange={payment.handleLocalChange}
          onInputValidity={payment.reportInputValidity}
        />
      ))}

      <Button
        variant="outline"
        size="sm"
        className="w-full gap-2"
        onClick={() => {
          payment.splitPaymentEqually();
        }}
      >
        <Users className="h-4 w-4" />
        Dividir igualmente
      </Button>

      <AnimatePresence>
        {remaining !== 0 && totalPaid > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm ${
              remaining > 0
                ? "bg-warning/10 text-warning-text"
                : "bg-destructive/10 text-destructive-text"
            }`}
          >
            <span>
              {remaining > 0 ? "Falta atribuir" : "Excedente"}
            </span>
            <span className="font-semibold tabular-nums">
              <Money cents={Math.abs(remaining)} />
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
