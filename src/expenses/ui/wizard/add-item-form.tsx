"use client";

import { motion } from "framer-motion";
import { X } from "lucide-react";
import { useRef, useState } from "react";
import { QuantityStepper } from "@/expenses/ui/quantity-stepper";
import { Button } from "@/shared/ui/button";
import { AMOUNT_HINT, CurrencyInput } from "@/shared/ui/currency-input";
import { Input } from "@/shared/ui/input";
import { haptics } from "@/shared/device/haptics";
import { popIn } from "@/shared/ui/animations";
import { computeExpenseLineTotalCents, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { brandExpenseCents } from "@/shared/kernel/cents";

interface AddItemFormProps {
  onAdd: (item: { description: string; quantity: number; unitPriceCents: number; totalPriceCents: number }) => void;
  /** Null while there is nothing to go back to. */
  onCancel: (() => void) | null;
  autoFocus: boolean;
}

/** Pressing a control must not pull focus out of the field: that would drop the keyboard mid-entry. */
function keepFocus(event: React.MouseEvent) {
  event.preventDefault();
}

export function AddItemForm({ onAdd, onCancel, autoFocus }: AddItemFormProps) {
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState(1000);
  const [priceCents, setPriceCents] = useState(0);
  const [priceValid, setPriceValid] = useState(true);
  const hasPrice = priceValid && priceCents > 0;
  const nameRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || !hasPrice) return;

    const total = computeExpenseLineTotalCents(quantity as ExpenseQuantity, brandExpenseCents(priceCents));
    if (!total.ok) return;

    onAdd({
      description: description.trim(),
      quantity,
      unitPriceCents: priceCents,
      totalPriceCents: total.value as number,
    });
    haptics.tap();

    setDescription("");
    setQuantity(1000);
    setPriceCents(0);
    nameRef.current?.focus();
  };

  return (
    <motion.form
      variants={popIn}
      initial="hidden"
      animate="visible"
      exit="exit"
      onSubmit={handleSubmit}
      className="space-y-2 p-3"
    >
      <div className="flex items-center gap-1">
        <Input
          ref={nameRef}
          aria-label="Nome do item novo"
          placeholder="Ex.: Pizza"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || hasPrice) return;
            e.preventDefault();
            if (description.trim()) priceRef.current?.focus();
          }}
          enterKeyHint="next"
          autoFocus={autoFocus}
          className="min-w-0 flex-1"
        />
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Fechar inclusão de item"
            className="shrink-0 text-muted-foreground"
            onClick={onCancel}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <QuantityStepper quantity={quantity} onChange={setQuantity} itemName={null} />
        <label className="flex h-11 min-w-24 flex-1 items-center gap-1 rounded-panel border border-input px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <span aria-hidden="true" className="text-base leading-6 text-muted-foreground fine-only:text-sm">
            R$
          </span>
          <CurrencyInput
            ref={priceRef}
            valueCents={priceCents}
            onChangeCents={setPriceCents}
            onValidityChange={setPriceValid}
            aria-label="Preço unitário"
            className="-my-px h-11 w-full min-w-0 rounded-none border-0 bg-transparent p-0 focus-visible:ring-0"
          />
        </label>
        <Button
          type="submit"
          className="ml-auto shrink-0"
          disabled={!description.trim() || !hasPrice}
          onMouseDown={keepFocus}
        >
          Adicionar
        </Button>
      </div>
      {!priceValid && (
        <p role="alert" className="px-1 text-sm text-destructive-text">
          {AMOUNT_HINT}
        </p>
      )}
    </motion.form>
  );
}
