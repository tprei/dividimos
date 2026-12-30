import type { RecentExpenseItem } from "@/expenses/application/expense-rows";
import { groupSizeLabel, lockedGroupName } from "@/groups/domain/event-names";
import type { DebtRow } from "@/groups/domain/debts";
import type { GroupAvatar, GroupSnapshot } from "@/groups/domain/group";
import type { MoneyRead } from "@/groups/application/money-read";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { SharedBillRef } from "@/ledger/domain/spending";

export interface PersonGroupRow {
  groupId: string;
  name: string;
  detail?: string;
  avatar?: GroupAvatar;
  isDm: boolean;
  read: MoneyRead;
  netCents: number;
}

export interface PersonGroupRowsInput {
  meId: string;
  firstName: string;
  sharedGroups: readonly GroupSnapshot[];
  groups: Readonly<Record<string, GroupSnapshot>>;
  debts: readonly DebtRow[];
  readOf: (groupId: string) => MoneyRead;
}

export function personGroupRows({
  meId,
  firstName,
  sharedGroups,
  groups,
  debts,
  readOf,
}: PersonGroupRowsInput): PersonGroupRow[] {
  const netByGroup = new Map<string, number>();
  for (const debt of debts) {
    const cents = debt.direction === "owed" ? debt.amountCents : -debt.amountCents;
    netByGroup.set(debt.groupId, (netByGroup.get(debt.groupId) ?? 0) + cents);
  }
  const shared = new Set(sharedGroups.map((snapshot) => snapshot.group.id));
  const rowOf = (snapshot: GroupSnapshot): PersonGroupRow => {
    const groupId = snapshot.group.id;
    const isDm = snapshot.group.kind === "dm";
    const read = readOf(groupId);
    let name = snapshot.group.name;
    if (isDm) name = "Conversa";
    else if (read === "locked") name = lockedGroupName(snapshot, meId);
    let detail: string | undefined;
    if (!isDm) detail = shared.has(groupId) ? groupSizeLabel(snapshot) : `${firstName} saiu do grupo`;
    return {
      groupId,
      name,
      detail,
      avatar: snapshot.overview?.avatar,
      isDm,
      read,
      netCents: netByGroup.get(groupId) ?? 0,
    };
  };
  const elsewhere = [...netByGroup.keys()]
    .filter((groupId) => !shared.has(groupId) && groups[groupId] !== undefined)
    .map((groupId) => rowOf(groups[groupId]));
  const rows = [...sharedGroups.map(rowOf), ...elsewhere];
  return [...rows.filter((row) => row.netCents !== 0), ...rows.filter((row) => row.netCents === 0)];
}

export interface PersonBillsInput {
  lastBills: readonly SharedBillRef[];
  expenses: Readonly<Record<string, ExpenseSummary>>;
  groups: Readonly<Record<string, GroupSnapshot>>;
}

export function personBillRows({ lastBills, expenses, groups }: PersonBillsInput): RecentExpenseItem[] {
  const rows: RecentExpenseItem[] = [];
  for (const { id } of lastBills) {
    const expense = expenses[id];
    if (expense === undefined || expense.status === "deleted") continue;
    const snapshot = groups[expense.groupId];
    if (snapshot === undefined) continue;
    rows.push({
      id,
      title: expense.title,
      totalCents: expense.totalCents,
      occurredOn: expense.occurredOn,
      groupName: snapshot.group.kind === "dm" ? "Conversa" : snapshot.group.name,
      myShareCents: expense.myShareCents,
      myPaidCents: expense.myPaidCents,
    });
  }
  return rows;
}
