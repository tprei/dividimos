import { conversationState } from "@/conversations/domain/conversation-state";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ChatMessage } from "@/groups/domain/message";
import type { BillMoney } from "@/ledger/domain/event-money";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { Person } from "@/people/domain/person";
import type { AppState } from "@/store/app-store";
import { floripa, sampleBill, sampleGroup, truco, vizinhos } from "./groups";
import { bia, caio, marina, nina, rafa } from "./people";
import { minutesAgo, timeDaysAgo } from "./time";

export interface SampleThread {
  messages: ChatMessage[];
  events: GroupEvent[];
}

function said(groupId: string, sender: Person, createdAt: string, content: string): ChatMessage {
  const id = `${groupId}-${sender.id}-${createdAt}`;
  return { id, clientId: `${id}-client`, groupId, senderId: sender.id, createdAt, sender, erased: false, content };
}

function billAdded(id: number, expense: ExpenseSummary, payer: Person, createdAt: string): GroupEvent {
  const bill: BillMoney = {
    totalCents: expense.totalCents,
    previousTotalCents: null,
    myShareCents: expense.myShareCents,
    myPaidCents: expense.myPaidCents,
    payerIds: [payer.id],
    change: null,
  };
  return {
    id,
    groupId: expense.groupId,
    actorId: payer.id,
    kind: "expense_created",
    expenseId: expense.id,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: payer,
    expenseTitle: expense.title,
    bill,
  };
}

function paid(id: number, settlement: Settlement, payer: Person): GroupEvent {
  const { groupId, fromKind, fromId, toUserId, amountCents, createdAt } = settlement;
  return {
    id,
    groupId,
    actorId: payer.id,
    kind: "settlement_recorded",
    expenseId: null,
    settlementId: settlement.id,
    subjectUserId: null,
    payload: { fromKind, fromId, toUserId, amountCents },
    createdAt,
    actor: payer,
    expenseTitle: null,
  };
}

function pix(groupId: string, from: Person, to: Person, amountCents: number, createdAt: string): Settlement {
  const id = `${groupId}-pix-${from.id}`;
  return {
    id,
    operationId: `${id}-operation`,
    groupId,
    fromKind: "user",
    fromId: from.id,
    toUserId: to.id,
    amountCents,
    status: "confirmed",
    createdBy: from.id,
    createdAt,
    confirmedAt: createdAt,
    voidedAt: null,
    voidedBy: null,
  };
}

function lastSaid(snapshot: GroupSnapshot, message: ChatMessage, unreadCount = 0): GroupSnapshot {
  const { senderId, createdAt, sender } = message;
  const content = message.content ?? "";
  return {
    ...snapshot,
    unreadCount,
    lastMessage: { senderId, createdAt, sender, erased: false, content },
    lastActivityAt: createdAt,
  };
}

export function settled(snapshot: GroupSnapshot): GroupSnapshot {
  return { ...snapshot, balances: snapshot.balances.map((balance) => ({ ...balance, netCents: 0 })) };
}

export function withoutBills(snapshot: GroupSnapshot): GroupSnapshot {
  return { ...settled(snapshot), recentExpenses: [], expenseCount: 0, settlements: [] };
}

export function invitedTo(snapshot: GroupSnapshot, inviter: Person): GroupSnapshot {
  return {
    ...withoutBills(snapshot),
    members: snapshot.members.map((member) =>
      member.userId === marina.id ? { ...member, status: "invited", invitedBy: inviter.id, acceptedAt: null } : member,
    ),
  };
}

function direct(id: string, other: Person): GroupSnapshot {
  const base = sampleGroup(id, "", [marina, other], { title: "", totalCents: 0, daysAgo: 30, payer: marina });
  return {
    ...withoutBills(base),
    group: { ...base.group, kind: "dm", dmUserA: marina.id, dmUserB: other.id },
    dmCounterparty: other,
  };
}

const caioDirect = direct("dm-caio", caio);

export const showTickets: ExpenseSummary = {
  ...sampleBill(caioDirect.group.id, [marina, caio], {
    title: "Ingressos do show",
    totalCents: 18_000,
    daysAgo: 1,
    payer: marina,
  }),
  id: "dm-caio-show",
};

export const lunch: ExpenseSummary = sampleBill(caioDirect.group.id, [marina, caio], {
  title: "Almoço no Mocotó",
  totalCents: 7_600,
  daysAgo: 0,
  payer: caio,
});

const caioPix = pix(caioDirect.group.id, caio, marina, 9_000, timeDaysAgo(1, 19, 24));

export const caioThread: SampleThread = {
  events: [
    billAdded(101, showTickets, marina, timeDaysAgo(1, 19, 2)),
    { ...paid(102, caioPix, caio), clears: "pair" },
    billAdded(103, lunch, caio, minutesAgo(95)),
  ],
  messages: [
    said(caioDirect.group.id, marina, timeDaysAgo(1, 19, 3), "Peguei os dois ingressos, sua parte ficou noventa"),
    said(caioDirect.group.id, caio, timeDaysAgo(1, 19, 20), "Show! Vou mandar o Pix agora"),
    said(caioDirect.group.id, marina, timeDaysAgo(1, 19, 31), "Chegou aqui, valeu"),
    said(caioDirect.group.id, caio, minutesAgo(94), "Hoje o almoço ficou comigo, depois a gente acerta"),
    said(caioDirect.group.id, marina, minutesAgo(40), "Fechou. Te pago amanhã sem falta"),
    said(caioDirect.group.id, caio, minutesAgo(38), "Sem pressa"),
  ],
};

export const caioDm: GroupSnapshot = lastSaid(
  {
    ...caioDirect,
    balances: [
      { kind: "user", participantId: marina.id, netCents: -3_800 },
      { kind: "user", participantId: caio.id, netCents: 3_800 },
    ],
    recentExpenses: [lunch, showTickets],
    expenseCount: 2,
    settlements: [caioPix],
  },
  caioThread.messages[5],
);

const rafaPix = pix(truco.group.id, rafa, caio, 4_200, timeDaysAgo(6, 11, 14));
export const pizza = truco.recentExpenses[0];

export const trucoThread: SampleThread = {
  events: [billAdded(201, pizza, caio, timeDaysAgo(7, 22, 5)), paid(202, rafaPix, rafa)],
  messages: [
    said(truco.group.id, bia, timeDaysAgo(7, 17, 40), "Hoje é na casa de quem?"),
    said(truco.group.id, caio, timeDaysAgo(7, 17, 42), "Aqui em casa, a partir das oito"),
    said(truco.group.id, marina, timeDaysAgo(7, 17, 50), "Levo o baralho e o gelo"),
    said(truco.group.id, caio, timeDaysAgo(7, 22, 6), "Lancei a pizza, deu quatro partes iguais"),
    said(truco.group.id, rafa, timeDaysAgo(6, 11, 12), "Bom dia, já vou acertar a minha"),
    said(truco.group.id, bia, timeDaysAgo(6, 11, 30), "Pago a minha no quinto dia útil, juro"),
    said(truco.group.id, marina, timeDaysAgo(6, 11, 33), "Revanche quinta que vem, hein"),
  ],
};

export const trucoChat: GroupSnapshot = lastSaid(
  {
    ...truco,
    balances: [
      { kind: "user", participantId: marina.id, netCents: -4_200 },
      { kind: "user", participantId: caio.id, netCents: 8_400 },
      { kind: "user", participantId: bia.id, netCents: -4_200 },
      { kind: "user", participantId: rafa.id, netCents: 0 },
    ],
    settlements: [rafaPix],
  },
  trucoThread.messages[6],
);

export const birthday: GroupSnapshot = lastSaid(
  settled(
    sampleGroup("aniversario", "Aniversário do Rafa", [marina, caio, rafa], {
      title: "Bolo e salgados",
      totalCents: 30_000,
      daysAgo: 24,
      payer: rafa,
    }),
  ),
  said("aniversario", rafa, timeDaysAgo(22, 15), "Obrigado, gente, foi demais"),
);

export const newYear: GroupSnapshot = {
  ...lastSaid(
    settled(
      sampleGroup("ubatuba", "Réveillon Ubatuba", [marina, bia, rafa], {
        title: "Casa na praia",
        totalCents: 180_000,
        daysAgo: 52,
        payer: bia,
      }),
    ),
    said("ubatuba", bia, timeDaysAgo(48, 10), "Tudo certo, até o ano que vem"),
  ),
  archivedAt: timeDaysAgo(45, 9),
};

const biaDm = lastSaid(direct("dm-bia", bia), said("dm-bia", bia, minutesAgo(12), "Me passa o endereço da feira?"), 2);

export const ninaInvite: GroupSnapshot = invitedTo(direct("dm-nina", nina), nina);

export const conversationList: GroupSnapshot[] = [
  biaDm,
  caioDm,
  lastSaid(vizinhos, said(vizinhos.group.id, nina, timeDaysAgo(1, 8, 15), "O portão voltou a travar"), 1),
  ninaInvite,
  lastSaid(floripa, said(floripa.group.id, marina, timeDaysAgo(3, 21), "Quem ainda falta mandar as fotos?")),
  trucoChat,
  birthday,
  newYear,
];

export function threadState(groupId: string, thread: SampleThread = { messages: [], events: [] }): Partial<AppState> {
  return {
    conversations: {
      [groupId]: conversationState({
        ...thread,
        messagesComplete: true,
        eventsComplete: true,
        reconcile: { status: "ready", readableThroughMessageId: null },
      }),
    },
  };
}
