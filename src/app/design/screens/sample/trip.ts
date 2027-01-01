import type { GroupSnapshot } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseDetail, Participant } from "@/ledger/domain/expense-record";
import type { AppState } from "@/store/app-store";
import { sampleDetail, userParticipant, userPayload } from "./bills";
import { groupsState, sampleGroup } from "./groups";
import { bia, caio, duda, marina, nina, rafa } from "./people";
import { dateDaysAgo, timeDaysAgo } from "./time";

const DINNER_CENTS = 56_000;
const DINNER_PART_CENTS = 8_000;
const DINNER_ID = "floripa-jantar";
const members = [marina, caio, bia, rafa, duda];
const joao = { id: "guest-joao", displayName: "João", expenseId: DINNER_ID, billCount: 14 };
const lu = { id: "guest-lu", displayName: "Lu", expenseId: DINNER_ID, billCount: 3 };

const base = sampleGroup("floripa", "Viagem Floripa", members, {
  title: "Jantar no Ribeirão",
  totalCents: DINNER_CENTS,
  daysAgo: 1,
  payer: marina,
});

function dinnerBalancesPaidBy(payerId: string): BalanceRow[] {
  return [
    ...members.map(({ id }) => ({
      kind: "user" as const,
      participantId: id,
      netCents: (id === payerId ? DINNER_CENTS : 0) - DINNER_PART_CENTS,
    })),
    { kind: "guest", participantId: joao.id, netCents: -DINNER_PART_CENTS },
    { kind: "guest", participantId: lu.id, netCents: -DINNER_PART_CENTS },
  ];
}

const dinnerBalances = dinnerBalancesPaidBy(marina.id);
const caioDinnerBalances = dinnerBalancesPaidBy(caio.id);

/** João paid what he owed to this person. */
function balancesPaidTo(receiverId: string, rows: readonly BalanceRow[]): BalanceRow[] {
  return rows.map((row) => {
    if (row.participantId === joao.id) return { ...row, netCents: 0 };
    return row.participantId === receiverId ? { ...row, netCents: row.netCents - DINNER_PART_CENTS } : row;
  });
}

/** Nina has not accepted the invitation and was out of the last dinner. */
export const trip: GroupSnapshot = {
  ...base,
  members: [
    ...base.members,
    { groupId: "floripa", userId: nina.id, status: "invited", invitedBy: marina.id, acceptedAt: null, user: nina },
  ],
  guests: [joao, lu],
  lastBillPeople: [...members.map(({ id }) => id), joao.id, lu.id],
  balances: balancesPaidTo(marina.id, dinnerBalances),
  expenseBalances: { [DINNER_ID]: dinnerBalances },
  payments: [
    {
      id: "floripa-joao-paid",
      expenseId: null,
      fromId: joao.id,
      toUserId: marina.id,
      amountCents: DINNER_PART_CENTS,
      createdAt: timeDaysAgo(0, 9),
    },
  ],
};

/** Caio paid the dinner, and João paid him what he owed. */
export const joaoPaidCaio: GroupSnapshot = {
  ...trip,
  balances: balancesPaidTo(caio.id, caioDinnerBalances),
  expenseBalances: { [DINNER_ID]: caioDinnerBalances },
  payments: trip.payments?.map((payment) => ({ ...payment, toUserId: caio.id })),
};

/** The last bill was a lunch without Lu. */
export const tripAfterLunch: GroupSnapshot = {
  ...trip,
  lastBillPeople: [...members.map(({ id }) => id), joao.id],
};

export const tripAfterRoom: GroupSnapshot = {
  ...tripAfterLunch,
  guests: [...trip.guests, { ...joao, id: "guest-joao-in-room", billCount: 1 }],
};

export const tripWithoutGuests: GroupSnapshot = { ...trip, guests: [], lastBillPeople: [] };

function guestParticipant(participantIndex: number, { id, displayName }: typeof joao): Participant {
  return {
    participantIndex,
    kind: "guest",
    shareCents: DINNER_PART_CENTS,
    paidCents: 0,
    user: null,
    guest: { id, displayName, claimLinkGeneration: 0 },
  };
}

function dinnerPaidBy(payer: (typeof members)[number]): ExpenseDetail {
  const diners = [
    ...members.map((person, index) =>
      userParticipant(index, person, DINNER_PART_CENTS, person === payer ? DINNER_CENTS : 0),
    ),
    guestParticipant(5, joao),
    guestParticipant(6, lu),
  ];
  return sampleDetail({
    id: DINNER_ID,
    daysAgo: 1,
    creator: marina,
    participants: diners,
    group: { id: trip.group.id, name: trip.group.name, kind: trip.group.kind },
    versions: [
      {
        expenseId: DINNER_ID,
        versionNo: 1,
        authorId: marina.id,
        createdAt: timeDaysAgo(1, 23),
        occurredOn: dateDaysAgo(1),
        title: "Jantar no Ribeirão",
        merchantName: null,
        expenseType: "single_amount",
        totalCents: DINNER_CENTS,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
        payload: { ...userPayload(diners, members.indexOf(payer), DINNER_CENTS), splitMethod: "equal" },
        changeSummary: null,
      },
    ],
  });
}

export const dinner = dinnerPaidBy(marina);
export const caioDinner = dinnerPaidBy(caio);

export function dinnerState(group: GroupSnapshot, detail: ExpenseDetail = dinner): Partial<AppState> {
  return {
    ...groupsState(group),
    expenseDetails: { [DINNER_ID]: detail },
    expenseHealth: {
      [DINNER_ID]: {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: true,
        lastRecordedVersionNo: 1,
      },
    },
  };
}
