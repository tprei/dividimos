import type { GroupSnapshot } from "@/groups/domain/group";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import type { GroupGuest } from "@/ledger/domain/spending";
import { truco } from "./groups";
import { bia } from "./people";

type Nets = Record<"marina" | "caio" | "bia" | "rafa", number>;

function trucoWith(nets: Nets): GroupSnapshot {
  return {
    ...truco,
    balances: Object.entries(nets).map(([participantId, netCents]) => ({ kind: "user", participantId, netCents })),
  };
}

export const payMore = trucoWith({ marina: -6_500, caio: 14_900, bia: -4_200, rafa: -4_200 });
export const payLess = trucoWith({ marina: -2_550, caio: 10_950, bia: -4_200, rafa: -4_200 });
export const payPartElsewhere = trucoWith({ marina: -4_200, caio: 3_000, bia: 2_200, rafa: -1_000 });
export const paySomeoneElse = trucoWith({ marina: -4_200, caio: 0, bia: 8_400, rafa: -4_200 });
export const even = trucoWith({ marina: 0, caio: 8_400, bia: -4_200, rafa: -4_200 });
export const nothingDue = trucoWith({ marina: 1_000, caio: -1_000, bia: 0, rafa: 0 });
export const collectOne = trucoWith({ marina: 4_200, caio: -4_200, bia: 0, rafa: 0 });

function payment(expenseId: string, fromId: string, toUserId: string, amountCents: number): PaymentRecord[] {
  return [{ id: `${expenseId}-${fromId}`, expenseId, fromId, toUserId, amountCents, createdAt: truco.group.createdAt }];
}

export const paidPart = { ...payMore, payments: payment("truco-bill", "marina", "caio", 4_200) };
export const paidSome = { ...payMore, payments: payment("truco-bill", "marina", "caio", 3_000) };
export const everyonePaid = { ...nothingDue, payments: payment("truco-cinema", "caio", "marina", 4_200) };
export const twoPaid = {
  ...trucoWith({ marina: 0, caio: 4_200, bia: 0, rafa: -4_200 }),
  payments: [...payment("truco-bill", "marina", "caio", 4_200), ...payment("truco-bill", "bia", "caio", 4_200)],
};
export const twoPaidOneLeft = {
  ...twoPaid,
  members: truco.members.filter(({ userId }) => userId !== bia.id),
  formerMembers: [bia],
  departedMembers: [bia],
};
export const paidOutsideTheBill = trucoWith({ marina: 0, caio: 8_400, bia: -4_200, rafa: -4_200 });

const guestLeo: GroupGuest = {
  id: "guest-leo",
  displayName: "Léo Andrade",
  expenseId: "truco-boteco",
  billCount: 3,
  onLastBill: true,
};
const guestTuca: GroupGuest = { id: "guest-tuca", displayName: "Tuca Bastos", expenseId: "truco-cinema", billCount: 1 };

function trucoWithLeo(nets: Nets, leoCents: number): GroupSnapshot {
  const group = trucoWith(nets);
  return {
    ...group,
    guests: [guestLeo],
    balances: [...group.balances, { kind: "guest", participantId: guestLeo.id, netCents: leoCents }],
  };
}

export const collectSeveral = trucoWithLeo({ marina: 23_798, caio: -7_112, bia: -4_444, rafa: -7_111 }, -5_131);
export const roomOwed = trucoWithLeo({ marina: -6_892, caio: 23_578, bia: -4_444, rafa: -7_111 }, -5_131);
export const roomSettled = trucoWithLeo({ marina: 0, caio: 16_686, bia: -4_444, rafa: -7_111 }, -5_131);
export const guestOwesTwo = trucoWithLeo({ marina: 5_000, caio: 3_000, bia: 0, rafa: 0 }, -8_000);
export const oneOfTwoGuestsOnLastBill = { ...guestOwesTwo, guests: [guestLeo, guestTuca] };
/** Léo's part of the R$ 150,00 barbecue is R$ 30,00, and he already paid it to Marina. */
export const leoPaidHisPart: GroupSnapshot = {
  ...trucoWithLeo({ marina: 9_000, caio: -3_000, bia: -3_000, rafa: -3_000 }, 0),
  payments: [{
    id: "leo-paid", expenseId: null, fromId: guestLeo.id, toUserId: "marina", amountCents: 3_000, createdAt: truco.group.createdAt,
  }],
  expenseBalances: {
    "truco-churrasco": trucoWithLeo({ marina: 12_000, caio: -3_000, bia: -3_000, rafa: -3_000 }, -3_000).balances,
  },
};
