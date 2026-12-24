"use client";

import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { hasPayerAmount, offersAmountFill } from "@/expenses/domain/payer-amounts";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { CurrencyInput } from "@/shared/ui/currency-input";

interface PayerFixedRowProps {
  user: PayerStepParticipant;
  participants: readonly PayerStepParticipant[];
  payerMap: ReadonlyMap<string, number>;
  localAmounts: ReadonlyMap<string, number>;
  grandTotal: number;
  remaining: number;
  onFillRemaining: (userId: string) => void;
  onAmountChange: (userId: string, cents: number) => void;
  onInputValidity: (userId: string, valid: boolean) => void;
}

export function PayerFixedRow({
  user,
  participants,
  payerMap,
  localAmounts,
  grandTotal,
  remaining,
  onFillRemaining,
  onAmountChange,
  onInputValidity,
}: PayerFixedRowProps) {
  const storeAmount = payerMap.get(user.id) || 0;
  const userCents = localAmounts.get(user.id) ?? storeAmount;
  const hasValue = hasPayerAmount(userCents, storeAmount);
  const othersFilled = participants.some(
    (p) => p.id !== user.id && (payerMap.get(p.id) || 0) > 0,
  );
  const showFillRemaining = offersAmountFill(hasValue, othersFilled, remaining);

  const sliderValue = storeAmount || 0;

  return (
    <div
      className={`rounded-xl border p-3 transition-all ${
        hasValue ? "border-primary/30 bg-primary/5" : "bg-card"
      }`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} size="sm" />
        <PersonLabel name={user.name} className="min-w-0 flex-1" nameClassName="text-sm font-semibold" />
        {showFillRemaining ? (
          <Button
            size="sm"
            variant="outline"
            className="text-xs gap-1 text-primary-text border-primary/30"
            onClick={() => onFillRemaining(user.id)}
          >
            Restante ({formatBRL(remaining)})
          </Button>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">R$</span>
            <CurrencyInput
              valueCents={userCents}
              onChangeCents={(cents) => onAmountChange(user.id, cents)}
              aria-label={`Valor pago por ${user.name}`}
              onValidityChange={(valid) => onInputValidity(user.id, valid)}
              maxCents={grandTotal}
              className="h-11 w-24 text-right text-base tabular-nums rounded-lg border border-input bg-transparent px-2.5 py-1 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
        )}
      </div>
      {!showFillRemaining && (
        <div className="mt-2">
          <AmountQuickAdd
            increments={[5, 10, 50, 100]}
            valueCents={userCents}
            onChangeCents={(cents) => onAmountChange(user.id, cents)}
          />
        </div>
      )}
      {!showFillRemaining && (
        <div className="mt-2">
          <input
            type="range"
            min="0"
            max={grandTotal}
            step={1}
            value={sliderValue}
            aria-label={`Valor pago por ${user.name}`}
            aria-valuetext={formatBRL(sliderValue)}
            onChange={(e) => {
              const cents = parseInt(e.target.value);
              onAmountChange(user.id, cents);
            }}
          />
        </div>
      )}
    </div>
  );
}
