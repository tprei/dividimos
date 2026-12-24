"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { AddItemForm } from "@/expenses/ui/wizard/add-item-form";
import { Money } from "@/shared/ui/money";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { Button } from "@/shared/ui/button";
import { springs } from "@/shared/ui/animations";
import { formatBRL } from "@/shared/kernel/cents";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { centsText } from "@/expenses/domain/item-division";
import type { ExpenseItem } from "@/expenses/domain/draft-expense";

export interface ItemsSectionProps {
  items: ExpenseItem[];
  amountTexts: Record<string, string>;
  invalidAmountIds: string[];
  serviceFeeText: string;
  serviceFeeCents: number;
  fixedFees: number;
  grandTotal: number;
  onDescriptionChange: (itemId: string, description: string) => void;
  onAmountChange: (itemId: string, text: string) => void;
  onServiceFeeChange: (text: string) => void;
  onRemoveItem: (itemId: string) => void;
  onAddItem: (item: {
    description: string;
    quantity: number;
    unitPriceCents: number;
    totalPriceCents: number;
  }) => void;
}

export function ItemsSection({
  items,
  amountTexts,
  invalidAmountIds,
  serviceFeeText,
  serviceFeeCents,
  fixedFees,
  grandTotal,
  onDescriptionChange,
  onAmountChange,
  onServiceFeeChange,
  onRemoveItem,
  onAddItem,
}: ItemsSectionProps) {
  const [addingItem, setAddingItem] = useState(items.length === 0);
  const [composing, setComposing] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  const showItemIcons = items.some((item) => isItemIcon(item.icon));
  // Only while the keyboard is up (see the `keyboard:` classes below): the
  // filled rows fold into one line so the form sits where the thumb is.
  const folded = addingItem && composing && !listOpen;
  const rowMotion = reducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, height: 0 },
        animate: { opacity: 1, height: "auto" },
        exit: { opacity: 0, height: 0 },
      };

  const stopComposing = () => {
    setComposing(false);
    setListOpen(false);
  };

  return (
    <div
      data-folded={folded || undefined}
      className="group/items space-y-3 px-4 py-3 keyboard:space-y-2 keyboard:py-2"
    >
      {items.length > 0 && (
        <button
          type="button"
          aria-expanded={false}
          // Keeps focus (and the keyboard) in the form while the list opens.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setListOpen(true)}
          className="hidden min-h-11 w-full items-center gap-2 rounded-panel border bg-card px-3 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted/60 keyboard:group-data-folded/items:flex"
        >
          <span className="relative flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={items.length}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
                transition={springs.snappy}
                className="font-semibold tabular-nums"
              >
                {items.length === 1 ? "1 item" : `${items.length} itens`}
              </motion.span>
            </AnimatePresence>
            <span aria-hidden="true" className="text-muted-foreground">·</span>
            <Money cents={grandTotal} className="text-sm" />
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      )}
      <div className="divide-y divide-border overflow-hidden rounded-panel border bg-card keyboard:group-data-folded/items:hidden">
        {items.length > 0 && (
          <ul aria-label="Itens" className="divide-y divide-border">
            <AnimatePresence initial={false}>
              {items.map((item) => {
                const invalid = invalidAmountIds.includes(item.id);
                const name = item.description || "item";
                const amountText = amountTexts[item.id] ?? centsText(item.totalPriceCents);
                return (
                  <motion.li
                    key={item.id}
                    {...rowMotion}
                    transition={springs.snappy}
                    className="overflow-hidden pr-1 pl-3"
                  >
                    <div className="flex min-h-11 items-center gap-1">
                      {showItemIcons && <ItemIcon icon={item.icon} className="mr-1" />}
                      <div className="min-w-0 flex-1">
                        <input
                          value={item.description}
                          onChange={(event) => onDescriptionChange(item.id, event.target.value)}
                          aria-label={`Nome do item ${item.description || "sem nome"}`}
                          className="-mx-1 h-11 w-full min-w-0 truncate rounded-control bg-transparent px-1 text-base font-semibold outline-none focus-visible:bg-muted/70 fine-only:text-sm"
                        />
                        {item.quantity !== 1000 && (
                          <p className="pointer-events-none -mt-3 pb-1 text-xs leading-4 text-muted-foreground tabular-nums">
                            {formatExpenseQuantity(item.quantity as ExpenseQuantity)} × {formatBRL(item.unitPriceCents)}
                          </p>
                        )}
                      </div>
                      <label className="flex h-11 max-w-[7.5rem] shrink-0 items-center justify-end gap-1 rounded-control px-2 focus-within:bg-muted/70 has-aria-invalid:ring-2 has-aria-invalid:ring-destructive/60">
                        <span aria-hidden="true" className="text-xs text-muted-foreground">R$</span>
                        <input
                          value={amountText}
                          onChange={(event) => onAmountChange(item.id, event.target.value)}
                          inputMode="decimal"
                          size={Math.max(4, amountText.length)}
                          aria-label={`Valor de ${name}`}
                          aria-invalid={invalid || undefined}
                          aria-describedby={invalid ? `item-amount-error-${item.id}` : undefined}
                          className="h-11 w-auto min-w-11 bg-transparent text-right text-base font-semibold tabular-nums outline-none [field-sizing:content] fine-only:text-sm"
                        />
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remover ${name}`}
                        className="shrink-0 text-muted-foreground hover:text-destructive-text"
                        onClick={() => onRemoveItem(item.id)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                    {invalid && (
                      <p id={`item-amount-error-${item.id}`} className="pb-1.5 text-xs font-semibold text-destructive-text">
                        Valor incompatível com a quantidade do item.
                      </p>
                    )}
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
        <div className="flex min-h-11 items-center gap-2 py-1 pr-12 pl-3 text-sm">
          <label htmlFor="itemized-service-fee" className="min-w-0 flex-1 truncate text-muted-foreground">
            Taxa de serviço
          </label>
          <span className="flex h-8 shrink-0 items-center gap-1 rounded-control border border-input bg-background pr-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
            <input
              id="itemized-service-fee"
              value={serviceFeeText}
              onChange={(event) => onServiceFeeChange(event.target.value)}
              inputMode="decimal"
              aria-label="Taxa de serviço (%)"
              className="-my-2 h-11 w-11 bg-transparent text-right text-base tabular-nums outline-none fine-only:text-sm"
            />
            <span aria-hidden="true" className="text-muted-foreground">%</span>
          </span>
          <Money cents={serviceFeeCents} className="min-w-16 shrink-0 text-right text-sm text-muted-foreground" />
        </div>
        {fixedFees > 0 && (
          <div className="flex min-h-11 items-center justify-between gap-3 pr-12 pl-3 text-sm text-muted-foreground">
            <span>Taxas fixas</span>
            <Money cents={fixedFees} className="text-sm" />
          </div>
        )}
        <div className="flex min-h-11 items-center justify-between gap-3 pr-12 pl-3 text-sm font-bold">
          <span>Total</span>
          <Money cents={grandTotal} className="text-sm font-bold" />
        </div>
      </div>
      <div
        onFocus={() => setComposing(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) stopComposing();
        }}
      >
        <AnimatePresence initial={false}>
          {addingItem ? (
            <AddItemForm
              onAdd={(item) => {
                onAddItem(item);
                setListOpen(false);
              }}
              onCancel={() => {
                stopComposing();
                setAddingItem(false);
              }}
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full border-dashed"
              onClick={() => setAddingItem(true)}
            >
              <Plus aria-hidden="true" />
              Adicionar item
            </Button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
