"use client";

import { motion } from "framer-motion";
import type { selectMyExpenseRows } from "@/expenses/application/expense-rows";
import { SwipeableExpenseCard } from "@/expenses/ui/list/swipeable-expense-card";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { formatOccurredOn } from "@/shared/kernel/dates";
import { staggerContainer, staggerItem } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { useAppStore } from "@/store/app-store";

function HistoryAvatar({ id, name }: { id: string; name: string }) {
  const groupId = useAppStore((s) => s.expenses[id]?.groupId);
  const avatar = useAppStore((s) => groupId ? s.groups[groupId]?.overview?.avatar : undefined);
  return <GroupAvatar name={name} groupId={groupId ?? id} avatar={avatar} size="sm" />;
}

function HistoryAmount({ id }: { id: string }) {
  const expense = useAppStore((s) => s.expenses[id]);
  if (!expense) return null;
  return (
    <span className="flex flex-col items-end text-right">
      <span className="text-sm font-semibold leading-5 text-foreground">
        <Money cents={expense.totalCents} size="sm" />
      </span>
      <span className="text-xs leading-4 text-muted-foreground">
        {expense.status === "deleted" ? (
          "Excluída"
        ) : (
          <>
            Sua parte <Money cents={expense.myShareCents} className="text-xs" tone={expense.myPaidCents >= expense.myShareCents ? "positive" : "negative"} />
          </>
        )}
      </span>
    </span>
  );
}

type HistoryBillsProps = {
  bills: ReturnType<typeof selectMyExpenseRows>;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onDelete: (expenseId: string) => void;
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
            <SwipeableExpenseCard enabled={!bill.deleted} onDelete={() => onDelete(bill.id)}>
              <ListRow
                href={`/app/bill/${bill.id}`}
                leading={<HistoryAvatar name={bill.groupName} id={bill.id} />}
                title={bill.title}
                subtitle={`${formatOccurredOn(bill.occurredOn)} · ${bill.groupName}`}
                trailing={<HistoryAmount id={bill.id} />}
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
