"use client";

import { motion } from "framer-motion";
import type { selectMyExpenseRows } from "@/expenses/application/expense-rows";
import { SwipeableExpenseCard } from "@/expenses/ui/list/swipeable-expense-card";
import { staggerContainer, staggerItem } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { DateTile } from "@/shared/ui/date-tile";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";
import { SectionCard } from "@/shared/ui/section-card";
import { useAppStore } from "@/store/app-store";

function HistoryTotal({ id }: { id: string }) {
  const expense = useAppStore((s) => s.expenses[id]);
  return expense ? <Money cents={expense.totalCents} size="sm" className="text-foreground" /> : null;
}

function HistoryPart({ id }: { id: string }) {
  const expense = useAppStore((s) => s.expenses[id]);
  if (!expense) return null;
  if (expense.status === "deleted") return <>Excluída</>;
  return <MyPart shareCents={expense.myShareCents} paidCents={expense.myPaidCents} />;
}

type HistoryBillsProps = {
  bills: ReturnType<typeof selectMyExpenseRows>;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onDelete: (bill: { id: string; title: string }) => void;
};

export function HistoryBills({ bills, hasMore, loadingMore, onLoadMore, onDelete }: HistoryBillsProps) {
  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="visible"
      className="mt-6 space-y-4"
    >
      <SectionCard className="divide-y divide-border">
        {bills.map((bill, index) => (
          <motion.div key={bill.id} variants={index < 6 ? staggerItem : undefined}>
            <SwipeableExpenseCard enabled={!bill.deleted} onDelete={() => onDelete(bill)}>
              <ListRow
                href={`/app/bill/${bill.id}`}
                leading={<DateTile date={bill.occurredOn} />}
                title={bill.title}
                subtitle={bill.groupName}
                amount={<HistoryTotal id={bill.id} />}
                note={<HistoryPart id={bill.id} />}
              />
            </SwipeableExpenseCard>
          </motion.div>
        ))}
      </SectionCard>

      {hasMore && (
        <Button
          variant="outline"
          size="sm"
          onClick={onLoadMore}
          pending={loadingMore}
          pendingLabel="Carregando…"
          className="w-full"
        >
          Carregar mais
        </Button>
      )}
    </motion.div>
  );
}
