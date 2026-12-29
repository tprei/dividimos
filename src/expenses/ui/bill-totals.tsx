"use client";

import { useId, type ReactNode } from "react";
import { AmountLine } from "@/expenses/ui/amount-line";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface BillTotalsProps {
  subtotalCents: number;
  serviceFeeText: string;
  serviceFeeInvalid: boolean;
  serviceFeeCents: number;
  fixedFeesCents: number;
  discountCents: number;
  totalCents: number;
  onServiceFeeChange: (text: string) => void;
  note?: ReactNode;
  className?: string;
}

export function BillTotals({
  subtotalCents,
  serviceFeeText,
  serviceFeeInvalid,
  serviceFeeCents,
  fixedFeesCents,
  discountCents,
  totalCents,
  onServiceFeeChange,
  note,
  className,
}: BillTotalsProps) {
  const feeId = useId();
  const errorId = `${feeId}-error`;
  return (
    <div className={cn("pt-1.5 text-sm", className)}>
      <AmountLine label="Subtotal" cents={subtotalCents} className="min-h-8" />
      <div className="flex min-h-11 flex-wrap items-center gap-x-2">
        <label htmlFor={feeId} className="flex-1 basis-20 leading-5 text-muted-foreground large-text:basis-full">
          Taxa de serviço
        </label>
        <span className="flex h-8 shrink-0 items-center gap-1 rounded-control border border-input bg-background pr-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20">
          <input
            id={feeId}
            value={serviceFeeText}
            onChange={(event) => onServiceFeeChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            aria-label="Taxa de serviço (%)"
            aria-invalid={serviceFeeInvalid || undefined}
            aria-describedby={serviceFeeInvalid ? errorId : undefined}
            className="-my-2 h-11 w-11 bg-transparent text-right text-base tabular-nums outline-none fine-only:text-sm"
          />
          <span aria-hidden="true" className="text-muted-foreground">%</span>
        </span>
        <Money cents={serviceFeeCents} size="sm" className="ml-auto min-w-16 shrink-0 text-right" />
      </div>
      {serviceFeeInvalid && (
        <p id={errorId} role="alert" className="pb-2 text-destructive-text">Use um número de 0 a 100.</p>
      )}
      {fixedFeesCents > 0 && <AmountLine label="Taxas fixas" cents={fixedFeesCents} className="min-h-8" />}
      {discountCents > 0 && <AmountLine label="Desconto" cents={-discountCents} className="min-h-8" />}
      {note}
      <p className="mt-1.5 flex min-h-13 flex-wrap items-center gap-x-3 border-t border-border py-2 text-base font-semibold">
        <span>Total</span>
        <Money cents={totalCents} className="ml-auto text-xl font-bold" />
      </p>
    </div>
  );
}
