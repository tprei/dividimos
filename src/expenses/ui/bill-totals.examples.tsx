"use client";

import { useRef, useState } from "react";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { AmountLine } from "@/expenses/ui/amount-line";
import { BillTotals, type BillServiceFee, type BillTotalsProps } from "@/expenses/ui/bill-totals";
import { ReceiptTotals } from "@/expenses/ui/receipt/receipt-totals";
import { useReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import type { ExampleSet } from "@/shared/ui/example";
import { SectionCard } from "@/shared/ui/section-card";

type TotalsProps = Omit<BillTotalsProps, "serviceFee" | "className"> & {
  serviceFee: Omit<BillServiceFee, "onChange">;
};

function Totals({ serviceFee, ...props }: TotalsProps) {
  const [text, setText] = useState(serviceFee.text);
  return (
    <SectionCard>
      <BillTotals {...props} serviceFee={{ ...serviceFee, text, onChange: setText }} className="px-4" />
    </SectionCard>
  );
}

function ReviewedTotals(printed: Partial<ScannedReceipt>) {
  const cardRef = useRef<HTMLDivElement>(null);
  const receipt: ScannedReceipt = {
    merchant: "Cantina da Praça",
    items: [{ description: "Almoço para dois", quantity: 1, unitPriceCents: 17_998, totalCents: 17_998 }],
    printedSubtotalCents: 17_998,
    adjustments: [],
    totalCents: 17_998,
    ...printed,
  };
  const review = useReceiptReview(receipt, "2026-03-14", cardRef);
  return (
    <SectionCard ref={cardRef}>
      <ReceiptTotals receipt={receipt} review={review} />
    </SectionCard>
  );
}

export const billTotalsExamples: ExampleSet = {
  slug: "bill-totals",
  name: "BillTotals",
  group: "shared",
  source: "src/expenses/ui/bill-totals.tsx",
  useWhen: "Use it as the end of a list of items whose fees can still change.",
  examples: [
    {
      id: "service-fee",
      title: "Service fee",
      render: () => (
        <Totals
          subtotalCents={18_000}
          serviceFee={{ text: "10", invalid: false, cents: 1800 }}
          totalCents={19_800}
        />
      ),
    },
    {
      id: "second-look",
      title: "Every line, with big amounts",
      render: () => (
        <Totals
          subtotalCents={1_234_567}
          serviceFee={{ text: "12,75", invalid: false, cents: 157_407 }}
          lines={
            <>
              <AmountLine label="Taxas fixas" cents={1500} className="min-h-8" />
              <AmountLine label="Desconto" cents={-123_456} className="min-h-8" />
            </>
          }
          totalCents={1_270_018}
        />
      ),
    },
    {
      id: "invalid-fee",
      title: "A percentage that cannot be read",
      render: () => (
        <Totals
          subtotalCents={18_000}
          serviceFee={{ text: "120", invalid: true, cents: 0 }}
          totalCents={18_000}
        />
      ),
    },
    {
      id: "receipt-lines",
      title: "Lines read from a receipt, one with a long label",
      render: () => (
        <ReviewedTotals
          adjustments={[
            {
              label: "CUPOM DE ANIVERSARIO CLUBE FIDELIDADE 25",
              kind: "discount",
              amountCents: 2_500,
              percentBasisPoints: 0,
            },
            { label: "Service fee", kind: "service_fee", amountCents: 199, percentBasisPoints: 0 },
          ]}
          totalCents={15_697}
        />
      ),
    },
    {
      id: "receipt-missing",
      title: "The receipt charges more than what was read",
      render: () => (
        <ReviewedTotals
          printedSubtotalCents={21_198}
          adjustments={[{ label: "Taxa de entrega", kind: "delivery_fee", amountCents: 500, percentBasisPoints: 0 }]}
          totalCents={21_698}
        />
      ),
    },
    {
      id: "receipt-left-over",
      title: "The receipt charges less than what was read",
      render: () => <ReviewedTotals totalCents={15_697} />,
    },
    {
      id: "receipt-discount-too-big",
      title: "A discount bigger than the items",
      render: () => (
        <ReviewedTotals
          adjustments={[{ label: "Cupom", kind: "discount", amountCents: 25_000, percentBasisPoints: 0 }]}
        />
      ),
    },
  ],
};
