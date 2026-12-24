"use client";

import { Minus, Plus, Trash2 } from "lucide-react";
import type { ReceiptItem } from "@/expenses/domain/receipt";
import {
  formatExpenseQuantity,
  MAX_EXPENSE_QUANTITY_MILLIUNITS,
  type ExpenseQuantity,
} from "@/shared/kernel/quantity";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

export type ReceiptItemEditorProps = {
  item: ReceiptItem;
  index: number;
  itemLabel: string;
  amountText: string;
  /** Ids of the messages under the row. Undefined while the field is valid. */
  nameErrorId: string | undefined;
  amountErrorId: string | undefined;
  onTogglePanel: (index: number) => void;
  onNameChange: (index: number, value: string) => void;
  onQuantityChange: (index: number, quantityMilliunits: number) => void;
  onAmountChange: (index: number, value: string) => void;
  onRemove: (index: number) => void;
};

export function ReceiptItemEditor({
  item,
  index,
  itemLabel,
  amountText,
  nameErrorId,
  amountErrorId,
  onTogglePanel,
  onNameChange,
  onQuantityChange,
  onAmountChange,
  onRemove,
}: ReceiptItemEditorProps) {
  return (
    <div className="space-y-3 border-t border-border bg-muted/30 px-4 pt-3 pb-4">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <label htmlFor={`receipt-item-${index}-name`} className="text-xs text-muted-foreground">
            Nome
          </label>
          <Input
            id={`receipt-item-${index}-name`}
            value={item.description}
            onChange={(event) => onNameChange(index, event.target.value)}
            aria-label={`Nome de ${itemLabel}`}
            aria-invalid={nameErrorId !== undefined}
            aria-describedby={nameErrorId}
            className="w-full bg-card"
          />
        </div>
        <p id={`receipt-item-${index}-quantity-label`} className="sr-only">
          Quantidade de {itemLabel}
        </p>
        <div
          role="group"
          aria-labelledby={`receipt-item-${index}-quantity-label`}
          className="flex h-11 shrink-0 items-center overflow-hidden rounded-lg border border-input bg-card"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={item.quantity <= 1000}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onQuantityChange(index, item.quantity - 1000)}
            aria-label={`Diminuir quantidade de ${itemLabel}`}
            className="size-11 rounded-none text-muted-foreground"
          >
            <Minus className="size-3.5" aria-hidden="true" />
          </Button>
          <span
            aria-live="polite"
            aria-atomic="true"
            className="min-w-7 text-center text-base font-semibold tabular-nums fine-only:text-sm"
          >
            {formatExpenseQuantity(item.quantity as ExpenseQuantity)}x
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={item.quantity + 1000 > MAX_EXPENSE_QUANTITY_MILLIUNITS}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onQuantityChange(index, item.quantity + 1000)}
            aria-label={`Aumentar quantidade de ${itemLabel}`}
            className="size-11 rounded-none text-muted-foreground"
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor={`receipt-item-${index}-amount`} className="text-xs text-muted-foreground">
          Valor total
        </label>
        <Input
          id={`receipt-item-${index}-amount`}
          value={amountText}
          onChange={(event) => onAmountChange(index, event.target.value)}
          inputMode="decimal"
          aria-label={`Valor total de ${itemLabel}`}
          aria-invalid={amountErrorId !== undefined}
          aria-describedby={amountErrorId}
          className="w-full bg-card text-right font-mono"
        />
      </div>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          className="h-11 flex-1 text-destructive hover:bg-destructive/10"
          onClick={() => onRemove(index)}
          aria-label={`Remover ${itemLabel}`}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Remover
        </Button>
        <Button variant="outline" className="h-11 flex-1 bg-card" onClick={() => onTogglePanel(index)}>
          Pronto
        </Button>
      </div>
    </div>
  );
}
