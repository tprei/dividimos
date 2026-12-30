import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import { ANA, BRUNO, CARLA, DIEGO, EVA, type SamplePerson } from "./sample-people";

export interface GroupBill {
  title: string;
  date: string;
  totalCents: number;
  paidBy: SamplePerson;
  sharedBy: readonly SamplePerson[];
}

export const GROUP_NAME = "Viagem pra Floripa";
export const GROUP_VIEWER = CARLA;
export const GROUP_PEOPLE = [EVA, ANA, CARLA, DIEGO, BRUNO];

export const GROUP_BILLS: readonly GroupBill[] = [
  { title: "Açaí na praia", date: "2026-01-18", totalCents: 4_800, paidBy: BRUNO, sharedBy: [BRUNO, EVA] },
  { title: "Passeio de barco", date: "2026-01-17", totalCents: 18_500, paidBy: DIEGO, sharedBy: [BRUNO, DIEGO] },
  { title: "Uber do aeroporto", date: "2026-01-16", totalCents: 5_960, paidBy: CARLA, sharedBy: [BRUNO, CARLA] },
  { title: "Airbnb no Campeche", date: "2026-01-16", totalCents: 46_250, paidBy: ANA, sharedBy: GROUP_PEOPLE },
];

export function shareOf({ totalCents, sharedBy }: GroupBill, person: SamplePerson): number {
  return sharedBy.includes(person) ? totalCents / sharedBy.length : 0;
}

export const GROUP_DEBTS: readonly Transfer[] = GROUP_BILLS.flatMap((bill) =>
  bill.sharedBy
    .filter((person) => person !== bill.paidBy)
    .map((person): Transfer => ({
      fromKind: "user",
      fromId: person.id,
      toId: bill.paidBy.id,
      amountCents: shareOf(bill, person),
    })),
);

export const GROUP_BALANCES: BalanceRow[] = GROUP_PEOPLE.map((person) => ({
  kind: "user",
  participantId: person.id,
  netCents: GROUP_BILLS.reduce(
    (net, bill) => net + (bill.paidBy === person ? bill.totalCents : 0) - shareOf(bill, person),
    0,
  ),
}));

export const GROUP_PIX: readonly Transfer[] = transfersFromBalances(GROUP_BALANCES);
