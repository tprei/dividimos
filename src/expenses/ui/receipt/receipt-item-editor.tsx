"use client";

import { Trash2 } from "lucide-react";
import { useRef, type FormEvent, type ReactNode } from "react";
import { QuantityPrice } from "@/expenses/ui/quantity-price";
import { QuantityStepper } from "@/expenses/ui/quantity-stepper";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

export interface ReceiptItemEditorProps {
  id: string;
  name: string;
  itemLabel: string;
  amountText: string;
  quantity: number;
  unitPriceCents: number | null;
  nameErrorId: string | undefined;
  amountErrorId: string | undefined;
  splitMode: ReactNode;
  problems: ReactNode;
  onNameChange: (name: string) => void;
  onQuantityChange: (quantity: number) => void;
  onAmountChange: (text: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function ReceiptItemEditor({
  id,
  name,
  itemLabel,
  amountText,
  quantity,
  unitPriceCents,
  nameErrorId,
  amountErrorId,
  splitMode,
  problems,
  onNameChange,
  onQuantityChange,
  onAmountChange,
  onRemove,
  onClose,
}: ReceiptItemEditorProps) {
  const amountRef = useRef<HTMLInputElement>(null);
  const price = quantity !== 1000 && unitPriceCents !== null && (
    <QuantityPrice quantity={quantity} unitPriceCents={unitPriceCents} className="text-sm" />
  );

  function finish(event: FormEvent) {
    event.preventDefault();
    if (name.trim() !== "" && amountText.trim() === "") amountRef.current?.focus();
    else onClose();
  }

  return (
    <form
      id={`${id}-editor`}
      aria-label={`Editar ${itemLabel}`}
      tabIndex={-1}
      onSubmit={finish}
      className="space-y-2 bg-muted/40 p-3 outline-none motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in"
    >
      <Input
        id={`${id}-name`}
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        placeholder="Nome do item"
        aria-label={`Nome de ${itemLabel}`}
        aria-invalid={nameErrorId !== undefined}
        aria-describedby={nameErrorId}
        autoComplete="off"
        enterKeyHint={amountText.trim() === "" ? "next" : "done"}
        className="font-semibold fine-only:text-base"
      />
      <div className="flex flex-wrap gap-2">
        <QuantityStepper quantity={quantity} onChange={onQuantityChange} itemName={itemLabel} />
        <label className="flex h-11 min-w-32 flex-1 items-center gap-1 rounded-panel border border-input bg-card px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20">
          <span aria-hidden="true" className="text-base leading-6 text-muted-foreground">R$</span>
          <input
            ref={amountRef}
            id={`${id}-amount`}
            value={amountText}
            onChange={(event) => onAmountChange(event.target.value)}
            inputMode="decimal"
            placeholder="0,00"
            aria-label={`Valor total de ${itemLabel}`}
            aria-invalid={amountErrorId !== undefined || undefined}
            aria-describedby={amountErrorId}
            autoComplete="off"
            enterKeyHint="done"
            className="-my-px h-11 w-full min-w-0 bg-transparent text-right text-base font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
        </label>
      </div>
      {(price || splitMode) && (
        <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3">
          {price}
          <div className="ml-auto">{splitMode}</div>
        </div>
      )}
      {problems}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          className="-ml-1 text-destructive-text hover:bg-destructive/10"
          onClick={onRemove}
          aria-label={`Remover ${itemLabel}`}
        >
          <Trash2 aria-hidden="true" />
          Remover
        </Button>
        <Button type="submit" variant="outline" className="ml-auto min-w-28 bg-card">Pronto</Button>
      </div>
    </form>
  );
}
