"use client";

import { haptics } from "@/shared/device/haptics";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import { Button } from "@/shared/ui/button";

export interface TypeSwitchProps {
  itemized: boolean;
  onSwitch: (type: ExpenseType) => void;
}

/** Turns one total into a list of items, or the list back into one total. */
export function TypeSwitch({ itemized, onSwitch }: TypeSwitchProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-primary-text"
      onClick={() => {
        haptics.selectionChanged();
        onSwitch(itemized ? "single_amount" : "itemized");
      }}
    >
      {itemized ? "Só o total" : "Por item"}
    </Button>
  );
}
