import { PersonDetailPage } from "@/shell/ui/person-page/person-detail-page";
import type { SharedSpending } from "@/ledger/domain/spending";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { AppState } from "@/store/app-store";
import {
  birthday,
  caioDm,
  lunch,
  pizza,
  settled,
  showTickets,
  trucoChat,
  withoutBills,
} from "../sample/conversations";
import { groupsState, vizinhos } from "../sample/groups";
import { caio } from "../sample/people";
import type { Screens } from "../screen";

const address = { path: `/app/people/${caio.id}`, params: { userId: caio.id } };

const bills: ExpenseSummary[] = [lunch, showTickets, pizza];

const shared: SharedSpending = {
  expenseCount: 4,
  totalCents: 72_400,
  myShareCents: 27_000,
  theirShareCents: 27_000,
  lastBills: bills.map(({ id, createdAt }) => ({ id, createdAt })),
};

const nothing: SharedSpending = {
  expenseCount: 0,
  totalCents: 0,
  myShareCents: 0,
  theirShareCents: 0,
  lastBills: [],
};

const history: Partial<AppState> = {
  sharedSpending: { [caio.id]: shared },
  expenses: Object.fromEntries(bills.map((bill) => [bill.id, bill])),
};

export const screens: Screens = {
  filled: {
    ...address,
    shell: "app",
    state: { ...groupsState(caioDm, trucoChat, birthday, vizinhos), ...history },
    render: () => <PersonDetailPage />,
  },
  empty: {
    ...address,
    shell: "app",
    state: { ...groupsState(withoutBills(caioDm), vizinhos), sharedSpending: { [caio.id]: nothing } },
    render: () => <PersonDetailPage />,
  },
  loading: { ...address, shell: "opening" },
  settled: {
    ...address,
    shell: "app",
    state: { ...groupsState(settled(caioDm), settled(trucoChat), birthday, vizinhos), ...history },
    render: () => <PersonDetailPage />,
  },
};
