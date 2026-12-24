"use client";

import { Minus, Plus } from "lucide-react";
import type { MouseEvent } from "react";
import { haptics } from "@/shared/device/haptics";
import {
  formatExpenseQuantity,
  MAX_EXPENSE_QUANTITY_MILLIUNITS,
  type ExpenseQuantity,
} from "@/shared/kernel/quantity";

const ONE_UNIT = 1000;

export interface QuantityStepperProps {
  quantity: number;
  onChange: (quantity: number) => void;
  itemName: string | null;
}

function keepKeyboardOpen(event: MouseEvent) {
  event.preventDefault();
}

const stepClass =
  "-my-px flex size-11 items-center justify-center text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:opacity-30";

export function QuantityStepper({ quantity, onChange, itemName }: QuantityStepperProps) {
  const subject = itemName === null ? "quantidade" : `quantidade de ${itemName}`;

  function step(change: number) {
    haptics.selectionChanged();
    onChange(quantity + change);
  }

  return (
    <div
      role="group"
      aria-label={itemName === null ? "Quantidade" : `Quantidade de ${itemName}`}
      className="flex h-11 shrink-0 items-center rounded-panel border border-input bg-card"
    >
      <button
        type="button"
        onMouseDown={keepKeyboardOpen}
        onClick={() => step(-ONE_UNIT)}
        disabled={quantity <= ONE_UNIT}
        aria-label={`Diminuir ${subject}`}
        className={`${stepClass} rounded-l-panel`}
      >
        <Minus className="size-3.5" aria-hidden="true" />
      </button>
      <span
        aria-live="polite"
        aria-atomic="true"
        className="min-w-7 text-center text-base font-semibold tabular-nums fine-only:text-sm"
      >
        {formatExpenseQuantity(quantity as ExpenseQuantity)}x
      </span>
      <button
        type="button"
        onMouseDown={keepKeyboardOpen}
        onClick={() => step(ONE_UNIT)}
        disabled={quantity + ONE_UNIT > MAX_EXPENSE_QUANTITY_MILLIUNITS}
        aria-label={`Aumentar ${subject}`}
        className={`${stepClass} rounded-r-panel`}
      >
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
