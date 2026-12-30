"use client";

import { Plus, TriangleAlert } from "lucide-react";
import { useId } from "react";
import type { ReceiptAdjustmentKind, ScannedReceipt } from "@/expenses/domain/receipt";
import { isAdjustmentValid, type ReviewAdjustment, type TotalsProblem } from "@/expenses/domain/receipt-review";
import { BillTotals } from "@/expenses/ui/bill-totals";
import { ReceiptAdjustmentRow } from "@/expenses/ui/receipt/receipt-adjustment-row";
import type { ReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { ADD_DISCOUNT_ID, ADD_FEE_ID, adjustmentFieldId } from "@/expenses/ui/receipt/use-review-adjustments";
import { formatBRL } from "@/shared/kernel/cents";
import { AMOUNT_HINT } from "@/shared/ui/currency-input";
import { PillButton } from "@/shared/ui/pill-button";

const NAMES_WITHOUT_LABEL: Record<ReceiptAdjustmentKind, string> = {
  discount: "Desconto",
  service_fee: "Taxa de serviço",
  delivery_fee: "Taxa de entrega",
  cover: "Couvert",
  tip: "Gorjeta",
  other_fee: "Taxa",
};

const TOTALS_PROBLEMS: Record<TotalsProblem, string> = {
  above_cap: "O total passa do limite de R$ 999.999,99.",
  discount_above_items: "O desconto não pode passar do subtotal.",
  nothing_left: "Com esse desconto não sobra nada para dividir.",
};

const EMPTY_OR_ZERO = /^(?:0(?:[.,]0{0,2})?)?$/;

function amountProblem(adjustment: ReviewAdjustment, problemsShown: boolean): string | null {
  if (isAdjustmentValid(adjustment)) return null;
  const emptyOrZero = EMPTY_OR_ZERO.test(adjustment.amountText);
  if (!problemsShown && emptyOrZero) return null;
  return emptyOrZero ? "Informe um valor maior que zero." : AMOUNT_HINT;
}

export interface ReceiptTotalsProps {
  receipt: ScannedReceipt;
  review: ReceiptReview;
}

export function ReceiptTotals({ receipt, review }: ReceiptTotalsProps) {
  const problemId = useId();
  const { totals } = review;
  const { problem } = totals;
  const discountsCauseProblem = problem === "discount_above_items" || problem === "nothing_left";

  return (
    <BillTotals
      subtotalCents={totals.subtotalCents}
      serviceFee={
        review.asksServiceRate
          ? {
              text: review.serviceFee,
              invalid: totals.serviceFeeBasisPoints === null,
              cents: totals.serviceFeeCents,
              onChange: review.setServiceFee,
            }
          : null
      }
      lines={<AdjustmentLines review={review} discountProblemId={discountsCauseProblem ? problemId : undefined} />}
      note={
        problem === null ? (
          <PrintedTotalNote printedCents={receipt.totalCents} totalCents={totals.totalCents} />
        ) : (
          <p id={problemId} role="alert" className="py-1 leading-5 text-destructive-text">
            {TOTALS_PROBLEMS[problem]}
          </p>
        )
      }
      totalCents={totals.totalCents}
      className="border-t border-border px-4"
    />
  );
}

function PrintedTotalNote({ printedCents, totalCents }: { printedCents: number; totalCents: number }) {
  if (printedCents <= 0 || printedCents === totalCents) return null;
  return (
    <p className="flex items-start gap-1.5 py-1 leading-5 text-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-text" />
      <span className="text-balance">{`Na nota o total é ${formatBRL(printedCents)}. Confira os itens.`}</span>
    </p>
  );
}

function AdjustmentLines({ review, discountProblemId }: { review: ReceiptReview; discountProblemId?: string }) {
  return (
    <div className="large-text:pt-2.5">
      {review.adjustments.map((adjustment) => {
        const { id, label, kind, amountText } = adjustment;
        const isDiscount = kind === "discount";
        return (
          <ReceiptAdjustmentRow
            key={id}
            inputId={adjustmentFieldId(id)}
            name={label.trim() || NAMES_WITHOUT_LABEL[kind]}
            isDiscount={isDiscount}
            amountText={amountText}
            problem={amountProblem(adjustment, review.problemsShown)}
            totalsProblemId={isDiscount ? discountProblemId : undefined}
            onAmountChange={(text) => review.changeAdjustment(id, text)}
            onRemove={() => review.removeAdjustment(id)}
          />
        );
      })}
      <div className="-ml-2 flex flex-wrap gap-x-1">
        <PillButton
          id={ADD_DISCOUNT_ID}
          tone="ghost"
          aria-label="Adicionar desconto"
          onClick={() => review.addAdjustment("discount")}
        >
          <Plus aria-hidden="true" />
          Desconto
        </PillButton>
        <PillButton
          id={ADD_FEE_ID}
          tone="ghost"
          aria-label="Adicionar taxa"
          onClick={() => review.addAdjustment("other_fee")}
        >
          <Plus aria-hidden="true" />
          Taxa
        </PillButton>
      </div>
    </div>
  );
}
