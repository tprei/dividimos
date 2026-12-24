"use client";

import { PayerSplit, type PayerSplitProps } from "@/expenses/ui/division/payer-split";
import { SplitSummary, type SplitSummaryRow } from "@/expenses/ui/division/split-summary";

export interface PaymentSectionProps extends PayerSplitProps {
  summary: readonly SplitSummaryRow[];
}

export function PaymentSection({ summary, ...payer }: PaymentSectionProps) {
  return (
    <div className="space-y-4 px-4 py-3">
      <PayerSplit {...payer} />
      <SplitSummary rows={summary} />
    </div>
  );
}
