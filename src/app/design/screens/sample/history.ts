import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import type { Charge } from "@/settlements/domain/charge";
import type { AppState } from "@/store/app-store";
import { ACTIVITY_READ_KEY } from "@/store/read-keys";
import { everyGroup, floripa, sampleBill, sampleGroup, truco, vizinhos } from "./groups";
import { bia, caio, duda, marina, nina, rafa } from "./people";
import { minutesAgo, timeDaysAgo } from "./time";

interface PastBill {
  id: string;
  group: GroupSnapshot;
  title: string;
  totalCents: number;
  daysAgo: number;
  payer: Person;
  deleted?: boolean;
}

function pastBill({ id, group, deleted, ...bill }: PastBill): ExpenseSummary {
  const people = group.members.map(({ user }) => user);
  return {
    ...sampleBill(group.group.id, people, bill),
    id,
    status: deleted ? "deleted" : "active",
  };
}

const bills: ExpenseSummary[] = [
  ...truco.recentExpenses,
  ...vizinhos.recentExpenses,
  pastBill({
    id: "cervejas",
    group: truco,
    title: "Cervejas no Bar do Zeca",
    totalCents: 9_600,
    daysAgo: 14,
    payer: marina,
  }),
  pastBill({
    id: "mercado",
    group: floripa,
    title: "Mercado da Lagoa",
    totalCents: 38_640,
    daysAgo: 18,
    payer: marina,
  }),
  pastBill({
    id: "uber",
    group: floripa,
    title: "Uber do aeroporto",
    totalCents: 7_200,
    daysAgo: 18,
    payer: bia,
    deleted: true,
  }),
  ...floripa.recentExpenses,
  pastBill({
    id: "dedetizacao",
    group: vizinhos,
    title: "Dedetização do prédio",
    totalCents: 18_000,
    daysAgo: 34,
    payer: marina,
  }),
  pastBill({ id: "espetinho", group: truco, title: "Espetinho do Zé", totalCents: 14_200, daysAgo: 42, payer: rafa }),
  pastBill({
    id: "interfone",
    group: vizinhos,
    title: "Troca do interfone",
    totalCents: 9_000,
    daysAgo: 48,
    payer: nina,
  }),
  pastBill({
    id: "passagens",
    group: floripa,
    title: "Passagens pra Floripa",
    totalCents: 196_000,
    daysAgo: 55,
    payer: marina,
  }),
].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export const billHistory: Partial<AppState> = {
  expenses: Object.fromEntries(bills.map((bill) => [bill.id, bill])),
  myExpenses: { ids: bills.map(({ id }) => id), cursor: null, complete: true, total: bills.length },
};

const openedBills = bills.filter(({ groupId }) => groupId !== vizinhos.group.id);

export const billHistoryWithLockedGroup: Partial<AppState> = {
  expenses: Object.fromEntries(openedBills.map((bill) => [bill.id, bill])),
  myExpenses: { ids: openedBills.map(({ id }) => id), cursor: null, complete: true, total: null },
};

export const noBills: Partial<AppState> = {
  expenses: {},
  myExpenses: { ids: [], cursor: null, complete: true, total: 0 },
};

type EventDetails = Pick<GroupEvent, "kind" | "createdAt"> & Partial<GroupEvent>;

function event(id: number, group: GroupSnapshot, actor: Person, details: EventDetails): GroupEvent {
  return {
    id,
    groupId: group.group.id,
    actorId: actor.id,
    actor,
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    expenseTitle: null,
    ...details,
  };
}

function billAdded(id: number, billId: string, group: GroupSnapshot, payer: Person, createdAt: string): GroupEvent {
  const bill = bills.find((candidate) => candidate.id === billId);
  return event(id, group, payer, {
    kind: "expense_created",
    createdAt,
    expenseId: billId,
    expenseTitle: bill?.title ?? null,
    bill: bill && {
      totalCents: bill.totalCents,
      previousTotalCents: null,
      myShareCents: bill.myShareCents,
      myPaidCents: bill.myPaidCents,
      payerIds: [payer.id],
      change: null,
    },
  });
}

function paid(id: number, group: GroupSnapshot, payer: Person, amountCents: number, createdAt: string): GroupEvent {
  return event(id, group, payer, {
    kind: "settlement_recorded",
    createdAt,
    settlementId: `settlement-${id}`,
    payload: { fromKind: "user", fromId: payer.id, toUserId: marina.id, amountCents },
    clears: "pair",
  });
}

const activity: GroupEvent[] = [
  event(12, truco, caio, {
    kind: "assignment_room_opened",
    createdAt: minutesAgo(20),
    expenseTitle: "Boteco da Esquina",
  }),
  paid(11, vizinhos, nina, 6_000, minutesAgo(55)),
  event(10, truco, caio, {
    kind: "expense_edited",
    createdAt: timeDaysAgo(1, 21, 10),
    expenseId: "truco-bill",
    expenseTitle: "Pizza do truco",
    bill: {
      totalCents: 16_800,
      previousTotalCents: 15_600,
      myShareCents: 4_200,
      myPaidCents: 0,
      payerIds: [caio.id],
      change: "total",
    },
  }),
  paid(9, floripa, bia, 49_000, timeDaysAgo(1, 9, 30)),
  billAdded(8, "truco-bill", truco, caio, timeDaysAgo(7, 22)),
  event(7, truco, marina, {
    kind: "member_invited",
    createdAt: timeDaysAgo(7, 18),
    payload: { userIds: [rafa.id] },
  }),
  billAdded(6, "vizinhos-bill", vizinhos, marina, timeDaysAgo(11, 19)),
  billAdded(5, "cervejas", truco, marina, timeDaysAgo(14, 23)),
  billAdded(4, "mercado", floripa, marina, timeDaysAgo(18, 16)),
  event(3, floripa, bia, {
    kind: "expense_deleted",
    createdAt: timeDaysAgo(18, 11),
    expenseId: "uber",
    expenseTitle: "Uber do aeroporto",
    bill: {
      totalCents: 7_200,
      previousTotalCents: null,
      myShareCents: 1_800,
      myPaidCents: 0,
      payerIds: [bia.id],
      change: "details",
    },
  }),
  billAdded(2, "floripa-bill", floripa, duda, timeDaysAgo(19, 20)),
  event(1, floripa, nina, { kind: "member_joined", createdAt: timeDaysAgo(20, 10) }),
];

export const activityHistory: Partial<AppState> = {
  activity: {
    items: activity,
    oldestId: 1,
    complete: false,
    readIds: [],
    dismissedIds: [],
  },
  reads: { ...everyGroup.reads, [ACTIVITY_READ_KEY]: { status: "ready" } },
};

interface SampleCharge {
  id: string;
  amountCents: number;
  description: string | null;
  createdAt: string;
  received: boolean;
}

function charge({ received, ...details }: SampleCharge): Charge {
  return {
    ...details,
    userId: marina.id,
    locked: false,
    status: received ? "received" : "pending",
    confirmedAt: received ? details.createdAt : null,
  };
}

const charges: Charge[] = [
  charge({
    id: "c6",
    amountCents: 3_500,
    description: "Brigadeiros da festa",
    createdAt: minutesAgo(8),
    received: false,
  }),
  charge({ id: "c5", amountCents: 4_200, description: "Pizza do truco", createdAt: minutesAgo(35), received: true }),
  charge({ id: "c4", amountCents: 1_500, description: "Rifa da formatura", createdAt: minutesAgo(70), received: true }),
  charge({
    id: "c3",
    amountCents: 8_000,
    description: "Conserto do portão",
    createdAt: timeDaysAgo(2, 19),
    received: true,
  }),
  charge({ id: "c2", amountCents: 12_750, description: null, createdAt: timeDaysAgo(6, 13), received: false }),
  charge({
    id: "c1",
    amountCents: 6_000,
    description: "Dedetização do prédio",
    createdAt: timeDaysAgo(30, 18),
    received: true,
  }),
];

function chargesState(rows: Charge[], receivedTodayCents: number | null): Partial<AppState> {
  return {
    vendorCharges: rows,
    chargeSummary: {
      cursor: null,
      complete: true,
      total: rows.length,
      receivedCount: rows.filter(({ status }) => status === "received").length,
      receivedTodayCents,
    },
  };
}

export const chargeHistory = chargesState(charges, 5_700);
export const noCharges = chargesState([], 0);
export const lockedChargeHistory = chargesState(
  charges.map((row) =>
    row.id === "c3" || row.id === "c1"
      ? {
          id: row.id,
          userId: row.userId,
          status: row.status,
          createdAt: row.createdAt,
          confirmedAt: row.confirmedAt,
          locked: true,
        }
      : row,
  ),
  5_700,
);

const republica = sampleGroup("republica", "República Vila Madalena", [marina, caio, duda], {
  title: "Internet de novembro",
  totalCents: 12_000,
  daysAgo: 23,
  payer: marina,
});

export const settledRepublica: GroupSnapshot = {
  ...republica,
  balances: republica.balances.map((balance) => ({ ...balance, netCents: 0 })),
};

const churrasco = sampleGroup("churrasco", "Churrasco da firma", [rafa, marina, nina, caio], {
  title: "Carne e carvão",
  totalCents: 32_000,
  daysAgo: 2,
  payer: rafa,
});

export const invitationToChurrasco: GroupSnapshot = {
  ...churrasco,
  members: churrasco.members.map((member) =>
    member.userId === marina.id ? { ...member, status: "invited", invitedBy: rafa.id, acceptedAt: null } : member,
  ),
};
