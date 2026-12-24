"use client";

import { Money } from "@/shared/ui/money";

interface ItemsTotalsProps {
  serviceFeeText: string;
  serviceFeeCents: number;
  fixedFees: number;
  grandTotal: number;
  onServiceFeeChange: (text: string) => void;
}

export function ItemsTotals({
  serviceFeeText,
  serviceFeeCents,
  fixedFees,
  grandTotal,
  onServiceFeeChange,
}: ItemsTotalsProps) {
  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center gap-2 py-1 pr-12 pl-3 text-sm">
        <label
          htmlFor="itemized-service-fee"
          className="flex-1 basis-16 leading-4 text-muted-foreground large-text:basis-full"
        >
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
        <Money cents={serviceFeeCents} className="ml-auto min-w-16 shrink-0 text-right text-sm text-muted-foreground" />
      </div>
      {fixedFees > 0 && (
        <div className="flex min-h-11 items-center justify-between gap-3 pr-12 pl-3 text-sm text-muted-foreground">
          <span>Taxas fixas</span>
          <Money cents={fixedFees} className="text-sm" />
        </div>
      )}
      <div className="flex min-h-11 items-center justify-between gap-3 pr-12 pl-3 text-sm font-bold">
        <span>Total</span>
        <Money cents={grandTotal} className="text-base font-bold" />
      </div>
    </>
  );
}
