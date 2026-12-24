"use client";

import { Receipt } from "lucide-react";
import Link from "next/link";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import type { selectHomeRecentBills } from "@/shell/ui/home/home-selectors";

type Props = {
  recentBills: ReturnType<typeof selectHomeRecentBills>;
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
          <ListRow
            key={bill.id}
            href={`/app/bill/${bill.id}`}
            title={bill.title}
            subtitle={[bill.groupName, bill.occurredOn]
              .filter(Boolean)
              .join(" · ")}
            leading={
              <Receipt
                className="size-5 text-muted-foreground"
                aria-hidden="true"
              />
            }
            trailing={<Money cents={bill.totalCents} size="sm" />}
          />
        ))}
      </SectionCard>
    </section>
  );
}
