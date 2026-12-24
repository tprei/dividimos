"use client";

import Link from "next/link";
import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import { RecentBillRow } from "@/expenses/ui/list/recent-bill-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

type Props = {
  recentBills: RecentExpenseItem[];
};

export function DashboardRecentBills({ recentBills }: Props) {
  return (
    <section>
      <SectionHeading
        title="Contas recentes"
        trailing={
          <Link
            href="/app/bills"
            className="-mt-3 -mb-1 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-primary-text hover:underline focus-visible:ring-3 focus-visible:ring-ring"
          >
            Ver todas
          </Link>
        }
      />
      <SectionCard>
        {recentBills.map((bill) => (
          <RecentBillRow key={bill.id} bill={bill} />
        ))}
      </SectionCard>
    </section>
  );
}
