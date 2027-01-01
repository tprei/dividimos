import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import { RecentBillRow } from "@/expenses/ui/list/recent-bill-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { RowSkeleton } from "@/shared/ui/skeleton";

export function PersonBillsSection({ bills }: { bills: RecentExpenseItem[] | null }) {
  return (
    <section aria-label="Últimas contas juntos" aria-busy={bills === null || undefined}>
      <SectionHeading title="Últimas contas juntos" />
      <SectionCard>
        {bills === null ? (
          <div role="status" aria-label="Carregando contas" className="divide-y divide-border">
            {[0, 1].map((row) => (
              <RowSkeleton key={row} leadingClassName="size-10 rounded-xl" trailingClassName="w-20" />
            ))}
          </div>
        ) : (
          bills.map((bill) => <RecentBillRow key={bill.id} bill={bill} />)
        )}
      </SectionCard>
    </section>
  );
}
