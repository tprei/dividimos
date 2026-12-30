import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import { RecentBillRow } from "@/expenses/ui/list/recent-bill-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { Skeleton } from "@/shared/ui/skeleton";

export function PersonBillsSection({ bills }: { bills: RecentExpenseItem[] | null }) {
  return (
    <section aria-label="Últimas contas juntos" aria-busy={bills === null || undefined}>
      <SectionHeading title="Últimas contas juntos" />
      <SectionCard>
        {bills === null ? (
          <div role="status" aria-label="Carregando contas" className="divide-y divide-border">
            {[0, 1].map((row) => (
              <PersonBillRowSkeleton key={row} />
            ))}
          </div>
        ) : (
          bills.map((bill) => <RecentBillRow key={bill.id} bill={bill} />)
        )}
      </SectionCard>
    </section>
  );
}

function PersonBillRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <Skeleton className="size-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center justify-between gap-3">
          <Skeleton className="h-4 w-32 max-w-full" />
          <Skeleton className="h-4 w-16 shrink-0" />
        </div>
        <div className="flex h-4 items-center justify-between gap-3">
          <Skeleton className="h-3 w-24 max-w-full" />
          <Skeleton className="h-3 w-20 shrink-0" />
        </div>
      </div>
    </div>
  );
}
