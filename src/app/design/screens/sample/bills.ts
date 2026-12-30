import type {
  ExpenseDetail,
  ExpensePayload,
  ExpenseVersion,
  Participant,
} from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { truco } from "./groups";
import { bia, caio, marina, rafa } from "./people";
import { dateDaysAgo, timeDaysAgo } from "./time";

const group = { id: truco.group.id, name: truco.group.name, kind: truco.group.kind };

function userParticipant(participantIndex: number, user: Person, shareCents: number, paidCents = 0): Participant {
  return { participantIndex, kind: "user", shareCents, paidCents, user, guest: null };
}

function userPayload(participants: readonly Participant[], payerIndex: number, totalCents: number): ExpensePayload {
  return {
    items: [],
    participants: participants.map(({ user, guest }) =>
      user
        ? { kind: "user", userId: user.id }
        : { kind: "guest", guestId: guest?.id ?? null, displayName: guest?.displayName ?? "" },
    ),
    shares: participants.map(({ shareCents }) => shareCents),
    payers: [{ participantIndex: payerIndex, amountCents: totalCents }],
    itemAssignments: null,
  };
}

interface SampleDetail {
  id: string;
  daysAgo: number;
  creator: Person;
  participants: Participant[];
  versions: ExpenseVersion[];
  deletedBy?: Person;
}

function sampleDetail({ id, daysAgo, creator, participants, versions, deletedBy }: SampleDetail): ExpenseDetail {
  const current = versions[versions.length - 1];
  return {
    expense: {
      id,
      groupId: group.id,
      creatorId: creator.id,
      status: deletedBy ? "deleted" : "active",
      currentVersionNo: current.versionNo,
      lastRecordedVersionNo: current.versionNo,
      occurredOn: current.occurredOn,
      createdAt: timeDaysAgo(daysAgo, 23),
      deletedAt: deletedBy ? timeDaysAgo(1, 9, 30) : null,
      deletedBy: deletedBy?.id ?? null,
    },
    current,
    versions,
    participants,
    group,
  };
}

const botecoItems = [
  { description: "Picanha na chapa", quantityMilliunits: 1000, unitPriceCents: 8900, totalPriceCents: 8900 },
  { description: "Chopp pilsen", quantityMilliunits: 8000, unitPriceCents: 1200, totalPriceCents: 9600 },
  { description: "Porção de mandioca", quantityMilliunits: 1000, unitPriceCents: 3200, totalPriceCents: 3200 },
  { description: "Caipirinha de limão", quantityMilliunits: 2000, unitPriceCents: 2200, totalPriceCents: 4400 },
  { description: "Água com gás", quantityMilliunits: 3000, unitPriceCents: 600, totalPriceCents: 1800 },
];

const botecoConsumption: readonly (readonly [itemIndex: number, participantIndex: number, amountCents: number])[] = [
  [0, 0, 2225],
  [0, 1, 2225],
  [0, 3, 2225],
  [0, 4, 2225],
  [1, 0, 1200],
  [1, 1, 3600],
  [1, 3, 3600],
  [1, 4, 1200],
  [2, 0, 640],
  [2, 1, 640],
  [2, 2, 640],
  [2, 3, 640],
  [2, 4, 640],
  [3, 0, 2200],
  [3, 2, 2200],
  [4, 2, 1200],
  [4, 4, 600],
];

const botecoTotalCents = 30_690;

const botecoParticipants: Participant[] = [
  userParticipant(0, marina, 6892, botecoTotalCents),
  userParticipant(1, caio, 7112),
  userParticipant(2, bia, 4444),
  userParticipant(3, rafa, 7111),
  {
    participantIndex: 4,
    kind: "guest",
    shareCents: 5131,
    paidCents: 0,
    user: null,
    guest: { id: "guest-leo", displayName: "Léo Andrade", claimLinkGeneration: 0 },
  },
];

const botecoVersion: ExpenseVersion = {
  expenseId: "truco-boteco",
  versionNo: 1,
  authorId: marina.id,
  createdAt: timeDaysAgo(3, 23),
  occurredOn: dateDaysAgo(3),
  title: "Boteco da Esquina",
  merchantName: "Boteco da Esquina",
  expenseType: "itemized",
  totalCents: botecoTotalCents,
  serviceFeeBasisPoints: 1000,
  fixedFeeCents: 0,
  discountCents: 0,
  payload: {
    ...userPayload(botecoParticipants, 0, botecoTotalCents),
    items: botecoItems,
    itemAssignments: botecoConsumption.map(([itemIndex, participantIndex, amountCents]) => ({
      itemIndex,
      participantIndex,
      amountCents,
    })),
  },
  changeSummary: null,
};

export const itemizedBill = sampleDetail({
  id: "truco-boteco",
  daysAgo: 3,
  creator: marina,
  participants: botecoParticipants,
  versions: [
    { ...botecoVersion, totalCents: 28_710, createdAt: timeDaysAgo(3, 23) },
    {
      ...botecoVersion,
      versionNo: 2,
      authorId: caio.id,
      createdAt: timeDaysAgo(2, 10),
      changeSummary: {
        title: null,
        totalCents: [28_710, botecoTotalCents],
        participantsAdded: [],
        participantsRemoved: [],
        payersChanged: false,
      },
    },
  ],
});

export const deliveryItems = [
  { description: "Strogonoff de frango", quantityMilliunits: 1000, unitPriceCents: 4500, totalPriceCents: 4500 },
  { description: "Feijoada individual", quantityMilliunits: 1000, unitPriceCents: 4500, totalPriceCents: 4500 },
  { description: "Parmegiana de berinjela", quantityMilliunits: 1000, unitPriceCents: 3999, totalPriceCents: 3999 },
  { description: "Filé com fritas", quantityMilliunits: 1000, unitPriceCents: 4999, totalPriceCents: 4999 },
];

const deliveryTotalCents = 15_697;

const deliveryParticipants = [
  userParticipant(0, marina, 3925, deliveryTotalCents),
  userParticipant(1, caio, 3925),
  userParticipant(2, bia, 3493),
  userParticipant(3, rafa, 4354),
];

export const discountedBill = sampleDetail({
  id: "truco-delivery",
  daysAgo: 1,
  creator: marina,
  participants: deliveryParticipants,
  versions: [
    {
      expenseId: "truco-delivery",
      versionNo: 1,
      authorId: marina.id,
      createdAt: timeDaysAgo(1, 13),
      occurredOn: dateDaysAgo(1),
      title: "Almoço do escritório",
      merchantName: "Cantina da Praça",
      expenseType: "itemized",
      totalCents: deliveryTotalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 199,
      discountCents: 2500,
      payload: {
        ...userPayload(deliveryParticipants, 0, deliveryTotalCents),
        items: deliveryItems,
        itemAssignments: deliveryItems.map(({ totalPriceCents }, index) => ({
          itemIndex: index,
          participantIndex: index,
          amountCents: totalPriceCents,
        })),
      },
      changeSummary: null,
    },
  ],
});

function singleAmountBill(input: {
  id: string;
  title: string;
  totalCents: number;
  daysAgo: number;
  payer: Person;
  people?: readonly Person[];
  guests?: readonly { id: string; displayName: string }[];
  deletedBy?: Person;
}): ExpenseDetail {
  const people = input.people ?? [marina, caio, bia, rafa];
  const guests = input.guests ?? [];
  const shareCents = input.totalCents / (people.length + guests.length);
  const participants = [
    ...people.map((person, index) => userParticipant(index, person, shareCents, person === input.payer ? input.totalCents : 0)),
    ...guests.map((guest, index): Participant => ({
      participantIndex: people.length + index, kind: "guest", shareCents, paidCents: 0, user: null, guest: { ...guest, claimLinkGeneration: 0 },
    })),
  ];
  return sampleDetail({
    id: input.id,
    daysAgo: input.daysAgo,
    creator: input.payer,
    participants,
    deletedBy: input.deletedBy,
    versions: [
      {
        expenseId: input.id,
        versionNo: 1,
        authorId: input.payer.id,
        createdAt: timeDaysAgo(input.daysAgo, 23),
        occurredOn: dateDaysAgo(input.daysAgo),
        title: input.title,
        merchantName: null,
        expenseType: "single_amount",
        totalCents: input.totalCents,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
        payload: userPayload(participants, people.indexOf(input.payer), input.totalCents),
        changeSummary: null,
      },
    ],
  });
}

export const singleTotalBill = singleAmountBill({
  id: "truco-bill",
  title: "Pizza do truco",
  totalCents: 16_800,
  daysAgo: 7,
  payer: caio,
});

export const pairBill = singleAmountBill({
  id: "truco-cinema",
  title: "Cinema com o Caio",
  totalCents: 8_400,
  daysAgo: 2,
  payer: marina,
  people: [marina, caio],
});

export const billWithLeo = singleAmountBill({
  id: "truco-churrasco",
  title: "Churrasco",
  totalCents: 15_000,
  daysAgo: 1,
  payer: marina,
  guests: [{ id: "guest-leo", displayName: "Léo Andrade" }],
});

export const deletedBill = singleAmountBill({
  id: "truco-uber",
  title: "Uber pra casa do Rafa",
  totalCents: 4_800,
  daysAgo: 4,
  payer: marina,
  deletedBy: caio,
});
