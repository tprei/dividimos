"use client";

import { Hash, Percent } from "lucide-react";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { Money } from "@/shared/ui/money";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PayerFixedSection } from "@/expenses/ui/wizard/payer-fixed-section";
import { PayerPercentageSection } from "@/expenses/ui/wizard/payer-percentage-section";
import type { usePayerStep } from "@/expenses/ui/wizard/use-payer-step";

interface PayerMultiPanelProps {
  participants: readonly PayerStepParticipant[];
  grandTotal: number;
  payment: ReturnType<typeof usePayerStep>;
  onSetPayerFull: (userId: string) => void;
}

export function PayerMultiPanel({ participants, grandTotal, payment, onSetPayerFull }: PayerMultiPanelProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Dividir pagamento</span>
        <Button
          variant="ghost"
          size="sm"
          className="text-xs"
          onClick={() => {
            payment.setChoosingSinglePayer(true);
          }}
        >
          Voltar para um pagador
        </Button>
      </div>

      <div className="flex rounded-xl bg-muted/50 p-1">
        {([
          { key: "fixed" as const, icon: Hash, label: "Valor fixo" },
          { key: "percentage" as const, icon: Percent, label: "Porcentagem" },
        ]).map((m) => (
          <button
            key={m.key}
            onClick={() => {
              haptics.selectionChanged();
              payment.changePaymentInputMode(m.key);
            }}
            className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors ${
              payment.paymentInputMode === m.key
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <m.icon className="h-3.5 w-3.5" />
            {m.label}
          </button>
        ))}
      </div>

      {payment.paymentInputMode === "percentage" && (
        <PayerPercentageSection
          participants={participants}
          grandTotal={grandTotal}
          localPercentages={payment.localPercentages}
          onSetPercentage={payment.setPercentage}
          onSplitEvenly={payment.splitPercentagesEqually}
        />
      )}
      {payment.paymentInputMode === "fixed" && (
        <PayerFixedSection participants={participants} grandTotal={grandTotal} payment={payment} />
      )}

      {payment.choosingSinglePayer && (
        <div className="rounded-2xl border bg-card p-4 space-y-2">
          <p className="text-sm font-bold">Quem pagou tudo?</p>
          {participants.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => {
                haptics.selectionChanged();
                onSetPayerFull(user.id);
                payment.setMultiMode(false);
                payment.setChoosingSinglePayer(false);
              }}
              className="w-full flex items-center justify-between rounded-xl border p-3 hover:border-primary/50 text-left transition-colors"
            >
              <span className="flex items-center gap-3">
                <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} size="sm" />
                <PersonLabel name={user.name} nameClassName="text-sm font-semibold" />
              </span>
              <span className="text-sm font-bold tabular-nums text-primary-text">
                <Money cents={grandTotal} />
              </span>
            </button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-xs"
            onClick={() => payment.setChoosingSinglePayer(false)}
          >
            Cancelar
          </Button>
        </div>
      )}
    </div>
  );
}
