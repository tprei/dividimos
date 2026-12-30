import { useMemo } from "react";
import { selectAggregateMoneyRead, selectMoneyRead, type MoneyRead } from "@/groups/application/money-read";
import { selectDebtRows, type DebtRow } from "@/groups/domain/debts";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { debtAwaitingPix } from "@/settlements/domain/copied-pix";
import type { CounterpartyDebt, PaymentMode } from "@/settlements/domain/payment-pair";
import { debtsForPix, samePair } from "@/settlements/domain/pix-people";
import { counterpartyDisplayNames } from "@/shell/domain/home-balance";
import { useAppStore } from "@/store/app-store";

export interface PixPeople {
  debts: DebtRow[];
  names: ReadonlyMap<string, string>;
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
  const read = useAppStore(selectAggregateMoneyRead);
  const { refreshing, refresh } = useRefreshGroups();

  const debts = useMemo(() => {
    const copied = debtAwaitingPix(rows, copiedPix, meId, groups, ledgerRead)?.debt;
    return debtsForPix(mode, rows, copied);
  }, [mode, rows, copiedPix, meId, groups, ledgerRead]);
  const names = useMemo(() => counterpartyDisplayNames(debts), [debts]);

  const openWith = (groupId: string, id: string) => {
    const pair = { groupId, counterpartyId: id };
    const cents = (direction: DebtRow["direction"]) =>
      [...debts, ...rows].find((debt) => debt.direction === direction && samePair(debt, pair))?.amountCents ?? 0;
    return { id, owedByMeCents: cents("owes"), owedToMeCents: cents("owed") };
  };

  return {
    debts,
    names,
    openWith,
    read,
    retrying: refreshing,
    retry: () => refresh(groupOrder.filter((id) => selectMoneyRead({ ledgerRead }, id) === "error")),
  };
}
