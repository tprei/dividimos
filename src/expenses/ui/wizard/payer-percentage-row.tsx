"use client";

import { percentText } from "@/expenses/domain/item-division";
import { percentLabel } from "@/expenses/domain/payer-percentages";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Money } from "@/shared/ui/money";
import { cn } from "@/shared/ui/cn";

interface PayerPercentageRowProps {
  user: PayerStepParticipant;
  basisPoints: number;
  amountCents: number;
  amountTone: string;
  showFillRemaining: boolean;
  remainingBasisPoints: number;
  onSetPercentage: (userId: string, text: string) => void;
}

export function PayerPercentageRow({
  user,
  basisPoints,
  amountCents,
  amountTone,
  showFillRemaining,
  remainingBasisPoints,
  onSetPercentage,
}: PayerPercentageRowProps) {
  return (
    <div
      className={`rounded-xl border p-3 transition-all ${
        basisPoints > 0 ? "border-primary/30 bg-primary/5" : "bg-card"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} size="sm" />
          <PersonLabel name={user.name} nameClassName="text-sm font-semibold" />
        </div>
        <div className="text-right">
          <span className="text-sm font-bold tabular-nums text-primary-text">
            {percentLabel(basisPoints)}%
          </span>
          <span className={cn("ml-2 text-xs tabular-nums", amountTone)}>
            <Money cents={amountCents} />
          </span>
        </div>
      </div>
      <div className="mt-2">
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={Math.round(basisPoints / 100)}
          aria-label={`Percentual pago por ${user.name}`}
          aria-valuetext={`${Math.round(basisPoints / 100)}%`}
          onChange={(e) => {
            onSetPercentage(user.id, percentText(Number(e.target.value) * 100));
          }}
        />
      </div>
      {showFillRemaining && (
        <button
          onClick={() => {
            onSetPercentage(user.id, percentText(remainingBasisPoints));
          }}
          className="mt-1.5 min-h-11 text-sm font-semibold text-primary-text"
        >
          Preencher restante ({percentLabel(remainingBasisPoints)}%)
        </button>
      )}
    </div>
  );
}
