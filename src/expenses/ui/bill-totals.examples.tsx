"use client";

import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { SectionCard } from "@/shared/ui/section-card";
import { BillTotals, type BillTotalsProps } from "@/expenses/ui/bill-totals";

function Totals(props: Omit<BillTotalsProps, "onServiceFeeChange" | "className">) {
  const [text, setText] = useState(props.serviceFeeText);
  return (
    <SectionCard>
      <BillTotals {...props} serviceFeeText={text} onServiceFeeChange={setText} className="px-4" />
    </SectionCard>
  );
}

export const billTotalsExamples: ExampleSet = {
  slug: "bill-totals",
  name: "BillTotals",
  group: "shared",
  source: "src/expenses/ui/bill-totals.tsx",
  useWhen: "Use it as the end of a list of items whose service fee can still change.",
  examples: [
    {
      id: "service-fee",
      title: "Service fee",
      render: () => (
        <Totals
          subtotalCents={18_000}
          serviceFeeText="10"
          serviceFeeInvalid={false}
          serviceFeeCents={1800}
          fixedFeesCents={0}
          discountCents={0}
          totalCents={19_800}
        />
      ),
    },
    {
      id: "second-look",
      title: "Every line, big amounts and a note",
      render: () => (
        <Totals
          subtotalCents={1_234_567}
          serviceFeeText="12,75"
          serviceFeeInvalid={false}
          serviceFeeCents={157_407}
          fixedFeesCents={1500}
          discountCents={123_456}
          totalCents={1_270_018}
          note={<p className="py-1 text-warning-text">Na nota o total é R$ 12.750,00. Confira os itens.</p>}
        />
      ),
    },
    {
      id: "invalid-fee",
      title: "A percentage that cannot be read",
      render: () => (
        <Totals
          subtotalCents={18_000}
          serviceFeeText="120"
          serviceFeeInvalid
          serviceFeeCents={0}
          fixedFeesCents={0}
          discountCents={0}
          totalCents={18_000}
        />
      ),
    },
  ],
};
