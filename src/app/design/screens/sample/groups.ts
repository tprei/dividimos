import type { GroupSnapshot } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import type { AppState } from "@/store/app-store";
import { bia, caio, duda, marina, nina, rafa } from "./people";
import { dateDaysAgo, timeDaysAgo } from "./time";

interface SampleBill {
  title: string;
  totalCents: number;
  daysAgo: number;
  payer: Person;
}

const GROUP_AGE_DAYS = 60;

export function sampleBill(groupId: string, people: readonly Person[], bill: SampleBill): ExpenseSummary {
  return {
    id: `${groupId}-bill`,
    groupId,
    creatorId: bill.payer.id,
    status: "active",
    occurredOn: dateDaysAgo(bill.daysAgo),
    createdAt: timeDaysAgo(bill.daysAgo, 20),
    versionNo: 1,
    title: bill.title,
    merchantName: null,
    expenseType: "single_amount",
    totalCents: bill.totalCents,
    myShareCents: bill.totalCents / people.length,
    myPaidCents: bill.payer.id === marina.id ? bill.totalCents : 0,
    participantCount: people.length,
  };
}

export function sampleGroup(id: string, name: string, people: readonly Person[], bill: SampleBill): GroupSnapshot {
  const shareCents = bill.totalCents / people.length;
  const joinedAt = timeDaysAgo(GROUP_AGE_DAYS, 12);
  const balances: BalanceRow[] = people.map((user) => ({
    kind: "user",
    participantId: user.id,
    netCents: (user.id === bill.payer.id ? bill.totalCents : 0) - shareCents,
  }));
  return {
    group: {
      id,
      kind: "group",
      name,
      creatorId: marina.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: joinedAt,
    },
    dmState: "normal",
    dmCounterparty: null,
    members: people.map((user) => ({
      groupId: id,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: joinedAt,
      user,
    })),
    balances,
    guests: [],
    settlements: [],
    payments: [],
    expenseBalances: { [`${id}-bill`]: balances },
    recentExpenses: [sampleBill(id, people, bill)],
    expenseCount: 1,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: timeDaysAgo(bill.daysAgo, 20),
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

export const truco = sampleGroup("truco", "Truco de quinta", [marina, caio, bia, rafa], {
  title: "Pizza do truco",
  totalCents: 16_800,
  daysAgo: 7,
  payer: caio,
});

export const vizinhos = sampleGroup("vizinhos", "Vizinhos do 302", [marina, nina, duda], {
  title: "Conserto do portão",
  totalCents: 24_000,
  daysAgo: 11,
  payer: marina,
});

export const floripa = sampleGroup("floripa", "Viagem Floripa", [marina, bia, duda, nina], {
  title: "Airbnb",
  totalCents: 128_000,
  daysAgo: 19,
  payer: duda,
});

export function groupsState(...groups: GroupSnapshot[]): Partial<AppState> {
  const byGroup = <Value>(value: (snapshot: GroupSnapshot) => Value) =>
    Object.fromEntries(groups.map((snapshot) => [snapshot.group.id, value(snapshot)]));
  return {
    groups: byGroup((snapshot) => snapshot),
    groupOrder: groups.map((snapshot) => snapshot.group.id),
    ledgerRead: byGroup(() => ({ kind: "ready", lastSeq: 1 })),
    reads: Object.fromEntries(groups.map((snapshot) => [`group:${snapshot.group.id}`, { status: "ready" }])),
  };
}

export const everyGroup = groupsState(truco, vizinhos, floripa);
