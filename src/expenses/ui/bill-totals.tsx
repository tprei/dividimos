"use client";

import { useId, type ReactNode } from "react";
import { AmountLine } from "@/expenses/ui/amount-line";
import { inlineFieldClass } from "@/expenses/ui/inline-field";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface BillServiceFee {
  text: string;
  invalid: boolean;
  cents: number;
  onChange: (text: string) => void;
}

export interface BillTotalsProps {
  subtotalCents: number;
  /** Null when the bill has no percentage to ask for. */
  serviceFee: BillServiceFee | null;
  lines?: ReactNode;
  note?: ReactNode;
  totalCents: number;
  className?: string;
}

export function BillTotals({ subtotalCents, serviceFee, lines, note, totalCents, className }: BillTotalsProps) {
  return (
    <div className={cn("pt-1.5 text-sm", className)}>
      <AmountLine label="Subtotal" cents={subtotalCents} className="min-h-8" />
      {serviceFee !== null && <ServiceFeeLine {...serviceFee} />}
      {lines}
      {note}
      <p className="mt-1.5 flex min-h-13 flex-wrap items-center gap-x-3 border-t border-border py-2 text-base font-semibold">
        <span>Total</span>
        <Money cents={totalCents} className="ml-auto text-xl font-bold" />
      </p>
    </div>
  );
}

function ServiceFeeLine({ text, invalid, cents, onChange }: BillServiceFee) {
  const feeId = useId();
  const errorId = `${feeId}-error`;
  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center gap-x-2">
        <label htmlFor={feeId} className="flex-1 basis-20 leading-5 text-muted-foreground large-text:basis-full">
          Taxa de serviço
        </label>
        <span className={cn(inlineFieldClass, "shrink-0 pr-2")}>
          <input
            id={feeId}
            value={text}
            onChange={(event) => onChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            aria-label="Taxa de serviço (%)"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            className="-my-2 h-11 w-11 bg-transparent text-right text-base tabular-nums outline-none fine-only:text-sm"
          />
          <span aria-hidden="true" className="text-muted-foreground">
            %
          </span>
        </span>
        <Money cents={cents} size="sm" className="ml-auto min-w-16 shrink-0 text-right" />
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="pb-2 text-destructive-text">
          Use um número de 0 a 100.
        </p>
      )}
    </>
  );
}
