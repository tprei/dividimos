"use client";

import { Users } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { percentBasisPoints, percentLabel, percentPreview, offersPercentFill } from "@/expenses/domain/payer-percentages";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PayerPercentageRow } from "@/expenses/ui/wizard/payer-percentage-row";

interface PayerPercentageSectionProps {
  participants: readonly PayerStepParticipant[];
  grandTotal: number;
  localPercentages: ReadonlyMap<string, string>;
  onSetPercentage: (userId: string, text: string) => void;
  onSplitEvenly: () => void;
}

function amountToneFor(remainingBasisPoints: number): string {
  if (remainingBasisPoints === 0) return "text-muted-foreground";
  if (remainingBasisPoints < 0) return "text-destructive-text";
  return "text-warning-text";
}

function summaryToneFor(remainingBasisPoints: number): string {
  if (remainingBasisPoints === 0) return "bg-success/10 text-success-text";
  if (remainingBasisPoints < 0) return "bg-destructive/10 text-destructive-text";
  return "bg-warning/10 text-warning-text";
}

export function PayerPercentageSection({
  participants,
  grandTotal,
  localPercentages,
  onSetPercentage,
  onSplitEvenly,
}: PayerPercentageSectionProps) {
  const basisPointsByUser = participants.map((user) =>
    percentBasisPoints(localPercentages.get(user.id)),
  );
  const preview = percentPreview(grandTotal, basisPointsByUser);
  const amountTone = amountToneFor(preview.remainingBasisPoints);
  return (
    <div className="space-y-3">
      {participants.map((user, index) => (
        <PayerPercentageRow
          key={user.id}
          user={user}
          basisPoints={basisPointsByUser[index]}
          amountCents={preview.amounts[index]}
          amountTone={amountTone}
          showFillRemaining={offersPercentFill(basisPointsByUser[index], preview)}
          remainingBasisPoints={preview.remainingBasisPoints}
          onSetPercentage={onSetPercentage}
        />
      ))}
      <Button
        variant="outline"
        size="sm"
        className="w-full gap-2"
        onClick={onSplitEvenly}
      >
        <Users className="h-4 w-4" />
        Dividir igualmente
      </Button>
      {preview.totalBasisPoints > 0 && (
        <div
          className={cn(
            "rounded-lg px-3 py-2 text-xs",
            summaryToneFor(preview.remainingBasisPoints),
          )}
        >
          <p className="flex justify-between gap-3">
            <span>Total: {percentLabel(preview.totalBasisPoints)}%</span>
            <Money cents={preview.allocatedTotal} className="text-xs" />
          </p>
          {preview.remainingBasisPoints > 0 && <p>Faltam {percentLabel(preview.remainingBasisPoints)}% para completar 100%</p>}
          {preview.remainingBasisPoints < 0 && <p>Excede 100% em {percentLabel(-preview.remainingBasisPoints)}%</p>}
        </div>
      )}
    </div>
  );
}
