"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Trash2 } from "lucide-react";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { Button } from "@/shared/ui/button";
import { springs } from "@/shared/ui/animations";
import { formatBRL } from "@/shared/kernel/cents";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { centsText } from "@/expenses/domain/item-division";
import type { DraftItem } from "@/expenses/domain/expense-draft";

interface ItemsListProps {
  items: DraftItem[];
  amountTexts: Record<string, string>;
  invalidAmountIds: string[];
  onDescriptionChange: (itemId: string, description: string) => void;
  onAmountChange: (itemId: string, text: string) => void;
  onRemoveItem: (itemId: string) => void;
}

export function ItemsList({
  items,
  amountTexts,
  invalidAmountIds,
  onDescriptionChange,
  onAmountChange,
  onRemoveItem,
}: ItemsListProps) {
  const reducedMotion = useReducedMotion();
  const showItemIcons = items.some((item) => isItemIcon(item.icon));
  const rowMotion = reducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, height: 0 },
        animate: { opacity: 1, height: "auto" },
        exit: { opacity: 0, height: 0 },
      };

  return (
    <>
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
                  <div className="flex min-h-11 items-center justify-end gap-1 large-text:flex-wrap">
                    {showItemIcons && <ItemIcon icon={item.icon} className="mr-1" />}
                    <div className="min-w-0 flex-1 large-text:basis-40">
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
    </>
  );
}
