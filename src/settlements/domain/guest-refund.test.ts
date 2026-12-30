import { describe, expect, it } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { guestRefunds, guestSharesOf } from "./guest-refund";

const JOAO = { id: "joao", displayName: "João", expenseId: "boat", billCount: 1 };
const LU = { id: "lu", displayName: "Lu", expenseId: "boat", billCount: 1 };

const owes = (participantId: string, cents: number): BalanceRow => ({ kind: "guest", participantId, netCents: -cents });

function paid(fromId: string, toUserId: string, amountCents: number, day: number): PaymentRecord {
  return { id: `${fromId}-${toUserId}-${day}`, expenseId: null, fromId, toUserId, amountCents, createdAt: `2026-12-${day}T10:00:00Z` };
}

/** João's part of the boat is R$ 50,00, and he paid all of it to Marina. */
const paidInFull = {
  guests: [JOAO],
  balances: [owes("joao", 0)],
  expenseBalances: { boat: [owes("joao", 5000)] },
  payments: [paid("joao", "marina", 5000, 20)],
} satisfies Partial<GroupSnapshot>;

const boatFor = (shares: Record<string, number>) => ({ expenseId: "boat", shares: new Map(Object.entries(shares)) });

describe("who gets money back when a bill changes", () => {
  it("is a guest whose part got lower than what they paid", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 3000 }))).toEqual([{
      guestId: "joao", owesCents: 3000, paidCents: 5000, refundCents: 2000, receiverIds: ["marina"],
      correction: { paymentIds: ["joao-marina-20"], keptCents: 3000 },
    }]);
  });

  it("is a guest who paid and leaves the bill, or whose bill is deleted", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({}))).toMatchObject([
      { owesCents: 0, refundCents: 5000, correction: { keptCents: 0 } },
    ]);
  });

  it("is nobody while the guest still owes at least what they paid", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 5000 }))).toEqual([]);
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 7000 }))).toEqual([]);
    const otherBills = { ...paidInFull, balances: [owes("joao", 4000)] };
    expect(guestRefunds(otherBills, "marina", boatFor({ joao: 1000 }))).toEqual([]);
  });
});

describe("the payments to correct", () => {
  const withPayments = (payments: PaymentRecord[]) => {
    const total = payments.reduce((sum, { amountCents }) => sum + amountCents, 0);
    return { ...paidInFull, expenseBalances: { boat: [owes("joao", total)] }, payments };
  };

  it("are the newest one that covers the refund alone", () => {
    const group = withPayments([paid("joao", "marina", 6000, 18), paid("joao", "marina", 4000, 20), paid("joao", "marina", 500, 21)]);
    expect(guestRefunds(group, "marina", boatFor({ joao: 7500 }))[0].correction)
      .toEqual({ paymentIds: ["joao-marina-20"], keptCents: 1000 });
  });

  it("are as many as it takes when none covers it alone, and only the last one is recorded again", () => {
    const group = withPayments([paid("joao", "marina", 2000, 18), paid("joao", "marina", 1000, 20), paid("joao", "marina", 1000, 21)]);
    expect(guestRefunds(group, "marina", boatFor({ joao: 1500 }))[0].correction)
      .toEqual({ paymentIds: ["joao-marina-21", "joao-marina-20", "joao-marina-18"], keptCents: 1500 });
  });

  it("belong to whoever received them, so nobody else can correct what they did not get", () => {
    const group = withPayments([paid("joao", "caio", 4000, 18), paid("joao", "marina", 1000, 20)]);
    const [refund] = guestRefunds(group, "marina", boatFor({ joao: 3000 }));
    expect(refund).toMatchObject({ refundCents: 2000, receiverIds: ["marina", "caio"], correction: null });
    expect(guestRefunds(group, "caio", boatFor({ joao: 3000 }))[0].correction)
      .toEqual({ paymentIds: ["joao-caio-18"], keptCents: 2000 });
  });

  it("are counted for each guest apart", () => {
    const group = {
      guests: [JOAO, LU],
      balances: [],
      expenseBalances: { boat: [owes("joao", 5000), owes("lu", 5000)] },
      payments: [paid("joao", "marina", 5000, 20), paid("lu", "marina", 5000, 20)],
    };
    expect(guestRefunds(group, "marina", boatFor({ joao: 4000, lu: 1000 })).map(({ guestId, refundCents }) => [guestId, refundCents]))
      .toEqual([["joao", 1000], ["lu", 4000]]);
  });
});

it("reads the guests' parts from the bill being saved, leaving out who is new in it", () => {
  const participants = [
    { kind: "user" as const, userId: "marina" },
    { kind: "guest" as const, guestId: "joao", displayName: "João" },
    { kind: "guest" as const, guestId: null, displayName: "Bento" },
  ];
  expect(guestSharesOf({ participants, shares: [100, 200, 300] })).toEqual(new Map([["joao", 200]]));
});
