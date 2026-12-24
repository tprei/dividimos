"use client";

import { motion } from "framer-motion";
import { Check, Split } from "lucide-react";
import type { PayerAmount } from "@/expenses/domain/payer-amounts";
import type { PayerStepParticipant } from "@/expenses/ui/wizard/payer-step";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { Money } from "@/shared/ui/money";
import { tapScale } from "@/shared/ui/animations";

interface PayerSinglePickerProps {
  participants: readonly PayerStepParticipant[];
  payers: readonly PayerAmount[];
  grandTotal: number;
  payerMap: ReadonlyMap<string, number>;
  onSetPayerFull: (userId: string) => void;
  onChooseMultiplePayers: () => void;
}

export function PayerSinglePicker({
  participants,
  payers,
  grandTotal,
  payerMap,
  onSetPayerFull,
  onChooseMultiplePayers,
}: PayerSinglePickerProps) {
  return (
    <div className="space-y-2">
      {participants.map((user) => {
        const isSelected = payerMap.has(user.id) && payers.length <= 1;
        return (
          <motion.button
            key={user.id}
            aria-pressed={isSelected}
            whileTap={{ scale: tapScale.card }}
            onClick={() => {
              haptics.selectionChanged();
              onSetPayerFull(user.id);
            }}
            className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-all ${
              isSelected
                ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                : "bg-card hover:border-primary/30"
            }`}
          >
            <span className="relative shrink-0">
              <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} size="sm" />
              {isSelected && (
                <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-card">
                  <Check className="size-3" aria-hidden="true" />
                </span>
              )}
            </span>
            <div className="min-w-0 flex-1">
              <PersonLabel name={user.name} nameClassName="text-sm font-semibold" />
              {isSelected && (
                <motion.p
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-primary-text"
                >
                  <Money cents={grandTotal} />
                </motion.p>
              )}
            </div>
          </motion.button>
        );
      })}

      <Button
        variant="outline"
        size="sm"
        className="w-full gap-2 border-dashed"
        onClick={() => {
          haptics.selectionChanged();
          onChooseMultiplePayers();
        }}
      >
        <Split className="h-4 w-4" />
        Mais de uma pessoa pagou
      </Button>
    </div>
  );
}
