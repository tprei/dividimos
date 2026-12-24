"use client";

import Link from "next/link";
import { DateTile } from "@/shared/ui/date-tile";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";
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
            subtitle={bill.groupName ?? undefined}
            leading={<DateTile date={bill.occurredOn} />}
            amount={<Money cents={bill.totalCents} size="sm" />}
            note={<MyPart shareCents={bill.myShareCents} paidCents={bill.myPaidCents} />}
          />
        ))}
      </SectionCard>
    </section>
  );
}
