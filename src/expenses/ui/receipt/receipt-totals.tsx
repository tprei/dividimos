"use client";

import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { Input } from "@/shared/ui/input";
import { Money } from "@/shared/ui/money";

export function ReceiptTotals({ receipt, review }: { receipt: ScannedReceipt; review: ReceiptReview }) {
  const { subtotalCents, serviceFeeBasisPoints, serviceFeeCents, totalCents, withinCap } = review.totals;
  const feeInvalid = serviceFeeBasisPoints === null;
  return (
    <div className="space-y-1 bg-muted/20 px-4 py-1">
      <div className="flex items-baseline justify-between gap-3 py-0.5">
        <span className="text-sm leading-5 text-muted-foreground">Subtotal</span>
        <Money cents={subtotalCents} className="text-sm" />
      </div>
      <div className="flex min-h-11 items-center gap-2">
        <label htmlFor="receipt-service-fee" className="min-w-0 flex-1 text-sm leading-5 text-muted-foreground">
          Taxa de serviço
        </label>
        <div className="flex h-11 shrink-0 items-center gap-1 rounded-lg border border-input bg-card px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <Input
            id="receipt-service-fee"
            value={review.serviceFee}
            onChange={(event) => review.setServiceFee(event.target.value)}
            inputMode="decimal"
            aria-label="Taxa de serviço (%)"
            aria-invalid={feeInvalid}
            aria-describedby={feeInvalid ? "receipt-service-fee-error" : undefined}
            className="-my-px w-16 border-0 bg-transparent p-0 text-right tabular-nums shadow-none focus-visible:ring-0"
          />
          <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
        </div>
        <Money cents={serviceFeeCents} className="min-w-16 shrink-0 text-right text-sm" />
      </div>
      {feeInvalid && (
        <p id="receipt-service-fee-error" className="pb-2 text-xs leading-4 text-destructive">
          Taxa de serviço inválida.
        </p>
      )}
      {receipt.fixedFeesCents > 0 && (
        <div className="flex min-h-14 items-baseline justify-between gap-3 py-2">
          <span className="text-sm leading-5 text-muted-foreground">
            Taxa impressa na nota
          </span>
          <Money cents={receipt.fixedFeesCents} className="text-base font-bold" />
        </div>
      )}
      {receipt.totalCents > 0 && receipt.totalCents !== totalCents && (
        <p className="pb-2 text-xs leading-4 text-muted-foreground">
          Na nota o total impresso é{" "}
          <Money cents={receipt.totalCents} className="text-xs" />. Confira os itens antes de continuar.
        </p>
      )}
      {!withinCap && (
        <p className="pb-2 text-xs leading-4 text-destructive">
          O total excede o limite permitido.
        </p>
      )}
    </div>
  );
}
