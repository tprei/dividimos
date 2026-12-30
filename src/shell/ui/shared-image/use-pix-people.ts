import { useMemo } from "react";
import {
  selectAggregateMoneyRead,
  selectDisplayedArchivedGroupIds,
  selectMoneyRead,
  type MoneyRead,
} from "@/groups/application/money-read";
import { selectDebtRows, type DebtRow } from "@/groups/domain/debts";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { debtAwaitingPix } from "@/settlements/domain/copied-pix";
import type { CounterpartyDebt, PaymentMode } from "@/settlements/domain/payment-pair";
import { debtsForPix, othersForPix, samePair, type PixCircle } from "@/settlements/domain/pix-people";
import { counterpartyDisplayNames } from "@/shell/domain/home-balance";
import { useAppStore } from "@/store/app-store";

export interface PixPeople {
  debts: DebtRow[];
  names: ReadonlyMap<string, string>;
  others: PixCircle[];
  /** What is open with this person in this group, in both directions. */
  openWith: (groupId: string, personId: string) => CounterpartyDebt;
  /** Not ready while some group's balance is still unknown, so nobody missing means nobody yet. */
  read: MoneyRead;
  retrying: boolean;
  retry: () => void;
}

/** Who the Pix in a comprovante can be with, as the ledger shows it now. */
export function usePixPeople(mode: PaymentMode, meId: string): PixPeople {
  const rows = useAppStore(selectDebtRows);
  const groups = useAppStore((state) => state.groups);
  const groupOrder = useAppStore((state) => state.groupOrder);
  const ledgerRead = useAppStore((state) => state.ledgerRead);
  const copiedPix = useAppStore((state) => state.copiedPix);
  const blockedUsers = useAppStore((state) => state.blockedUsers);
  const archivedIds = useAppStore(selectDisplayedArchivedGroupIds);
  const read = useAppStore(selectAggregateMoneyRead);
  const { refreshing, refresh } = useRefreshGroups();

  const debts = useMemo(() => {
    const copied = debtAwaitingPix(rows, copiedPix, meId, groups, ledgerRead)?.debt;
    return debtsForPix(mode, rows, copied);
  }, [mode, rows, copiedPix, meId, groups, ledgerRead]);
  const names = useMemo(() => counterpartyDisplayNames(debts), [debts]);
  const others = useMemo(() => {
    const known = groupOrder.filter((id) => selectMoneyRead({ ledgerRead }, id) === "ready" && !archivedIds.has(id));
    return othersForPix({
      groups: known.flatMap((id) => groups[id] ?? []),
      meId,
      blockedIds: new Set(blockedUsers.map((user) => user.id)),
      listed: debts,
    });
  }, [groupOrder, ledgerRead, archivedIds, groups, meId, blockedUsers, debts]);

  const openWith = (groupId: string, id: string) => {
    const pair = { groupId, counterpartyId: id };
    const cents = (direction: DebtRow["direction"]) =>
      [...debts, ...rows].find((debt) => debt.direction === direction && samePair(debt, pair))?.amountCents ?? 0;
    return { id, owedByMeCents: cents("owes"), owedToMeCents: cents("owed") };
  };

  return {
    debts,
    names,
    others,
    openWith,
    read,
    retrying: refreshing,
    retry: () => refresh(groupOrder.filter((id) => selectMoneyRead({ ledgerRead }, id) === "error")),
  };
}
