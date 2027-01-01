"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import type { DraftState } from "@/expenses/application/draft-store";
import { AmountLine } from "@/expenses/ui/amount-line";
import { BillTotals } from "@/expenses/ui/bill-totals";
import { AddItemForm } from "@/expenses/ui/wizard/add-item-form";
import type { ItemizedInputs } from "@/expenses/ui/wizard/use-itemized-inputs";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { springs } from "@/shared/ui/animations";
import { ItemsList } from "./items-list";

export interface ItemsSectionProps {
  /** Puts the cursor in the first item while the list is empty. */
  autoFocus: boolean;
  store: Pick<DraftState, "items" | "addItem" | "removeItem" | "updateItem">;
  /** The amounts as they are typed. */
  inputs: ItemizedInputs;
  serviceFeeCents: number;
  fixedFees: number;
  discountCents: number;
  grandTotal: number;
}

export function ItemsSection({
  autoFocus,
  store,
  inputs,
  serviceFeeCents,
  fixedFees,
  discountCents,
  grandTotal,
}: ItemsSectionProps) {
  const { items } = store;
  const [addingItem, setAddingItem] = useState(items.length === 0);
  const [startsFocused, setStartsFocused] = useState(autoFocus);
  const [composing, setComposing] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  // Only while the keyboard is up (see the `keyboard:` classes below): the
  // filled rows fold into one line so the form sits where the thumb is.
  const folded = addingItem && composing && !listOpen;

  const stopComposing = () => {
    setComposing(false);
    setListOpen(false);
  };

  return (
    <div data-folded={folded || undefined} className="group/items border-t border-border">
      {items.length > 0 && (
        <button
          type="button"
          aria-expanded={false}
          // Keeps focus (and the keyboard) in the form while the list opens.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setListOpen(true)}
          className="hidden min-h-11 w-full items-center gap-2 px-4 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-muted/60 keyboard:group-data-folded/items:flex"
        >
          <span className="relative flex min-w-0 flex-1 items-baseline justify-between gap-3 overflow-hidden">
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
            <Money cents={grandTotal} className="text-sm" />
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      )}
      {items.length > 0 && (
        <div className="divide-y divide-border keyboard:group-data-folded/items:hidden">
          <ItemsList
            items={items}
            amountTexts={inputs.amountInputs}
            invalidAmountIds={inputs.invalidAmountIds}
            onDescriptionChange={(itemId, description) => store.updateItem(itemId, { description })}
            onAmountChange={inputs.changeAmount}
            onRemoveItem={store.removeItem}
          />
          <BillTotals
            subtotalCents={items.reduce((sum, item) => sum + item.totalPriceCents, 0)}
            serviceFee={{
              text: inputs.serviceFeeInput,
              invalid: inputs.serviceFeeInvalid,
              cents: serviceFeeCents,
              onChange: inputs.changeServiceFee,
            }}
            lines={
              <>
                {fixedFees > 0 && <AmountLine label="Taxas fixas" cents={fixedFees} className="min-h-8" />}
                {discountCents > 0 && <AmountLine label="Desconto" cents={-discountCents} className="min-h-8" />}
              </>
            }
            totalCents={grandTotal}
            className="pr-12 pl-3 large-text:pr-3"
          />
        </div>
      )}
      <div
        className={items.length > 0 ? "border-t border-border" : undefined}
        onFocus={() => setComposing(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) stopComposing();
        }}
      >
        <AnimatePresence initial={false}>
          {addingItem || items.length === 0 ? (
            <AddItemForm
              autoFocus={startsFocused}
              onAdd={(item) => {
                store.addItem(item);
                setListOpen(false);
              }}
              onCancel={
                items.length > 0
                  ? () => {
                      stopComposing();
                      setAddingItem(false);
                    }
                  : null
              }
            />
          ) : (
            <Button
              type="button"
              variant="ghost"
              className="h-12 w-full rounded-none text-primary-text focus-visible:ring-inset"
              onClick={() => {
                setStartsFocused(true);
                setAddingItem(true);
              }}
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
