import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import { DateTile } from "@/shared/ui/date-tile";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";

export function RecentBillRow({ bill }: { bill: RecentExpenseItem }) {
  return (
    <ListRow
      href={`/app/bill/${bill.id}`}
      title={bill.title}
      subtitle={bill.groupName}
      leading={<DateTile date={bill.occurredOn} />}
      amount={<Money cents={bill.totalCents} size="sm" />}
      note={<MyPart shareCents={bill.myShareCents} paidCents={bill.myPaidCents} />}
    />
  );
}
