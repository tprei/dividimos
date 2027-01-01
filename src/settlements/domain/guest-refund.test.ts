import { describe, expect, it } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { agreedCorrections, guestRefunds, guestSharesOf, receiverToAsk } from "./guest-refund";

const JOAO = { id: "joao", displayName: "João", expenseId: "boat", billCount: 1 };
const LU = { id: "lu", displayName: "Lu", expenseId: "boat", billCount: 1 };

const owes = (participantId: string, cents: number): BalanceRow => ({ kind: "guest", participantId, netCents: -cents });

function paid(fromId: string, toUserId: string, amountCents: number, day: number): PaymentRecord {
  return {
    id: `${fromId}-${toUserId}-${day}`,
    expenseId: null,
    fromId,
    toUserId,
    amountCents,
    createdAt: `2026-12-${day}T10:00:00Z`,
  };
}

/** João's part of the boat is R$ 50,00, and he paid all of it to Marina. */
const paidInFull = {
  guests: [JOAO],
  balances: [owes("joao", 0)],
  expenseBalances: { boat: [owes("joao", 5000)] },
  payments: [paid("joao", "marina", 5000, 20)],
} satisfies Partial<GroupSnapshot>;

const boatFor = (shares: Record<string, number>) => ({ expenseId: "boat", shares: new Map(Object.entries(shares)) });
const NO_DEBTS = { shown: [], on: () => [] };

describe("who gets money back when a bill changes", () => {
  it("is a guest whose part got lower than what they paid", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 3000 }))).toEqual([
      {
        guestId: "joao",
        paidCents: 5000,
        refundCents: 2000,
        returns: [{ receiverId: "marina", cents: 2000 }],
        correction: { paymentIds: ["joao-marina-20"], keptCents: 3000 },
        beyondReceivedCents: 0,
      },
    ]);
  });

  it("is a guest who paid and leaves the bill, or whose bill is deleted", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({}))).toMatchObject([
      { paidCents: 5000, refundCents: 5000, correction: { keptCents: 0 } },
    ]);
  });

  it("is nobody while the guest still owes at least what they paid", () => {
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 5000 }))).toEqual([]);
    expect(guestRefunds(paidInFull, "marina", boatFor({ joao: 7000 }))).toEqual([]);
    const otherBills = { ...paidInFull, balances: [owes("joao", 4000)] };
    expect(guestRefunds(otherBills, "marina", boatFor({ joao: 1000 }))).toEqual([]);
  });

  it("is nobody while an older history already owes the guest and their part does not get lower", () => {
    const overpaid = {
      ...paidInFull,
      balances: [owes("joao", -2000)],
      payments: [paid("joao", "marina", 7000, 20)],
    };
    expect(guestRefunds(overpaid, "marina", boatFor({ joao: 5000 }))).toEqual([]);
    expect(guestRefunds(overpaid, "marina", boatFor({ joao: 6000 }))).toEqual([]);
    expect(guestRefunds(overpaid, "marina", boatFor({ joao: 4000 }))).toMatchObject([
      { paidCents: 7000, refundCents: 3000, correction: { keptCents: 4000 } },
    ]);
  });
});

describe("the payments to correct", () => {
  const withPayments = (payments: PaymentRecord[]) => {
    const total = payments.reduce((sum, { amountCents }) => sum + amountCents, 0);
    return { ...paidInFull, expenseBalances: { boat: [owes("joao", total)] }, payments };
  };

  it("are the newest one that covers the refund alone", () => {
    const group = withPayments([
      paid("joao", "marina", 6000, 18),
      paid("joao", "marina", 4000, 20),
      paid("joao", "marina", 500, 21),
    ]);
    expect(guestRefunds(group, "marina", boatFor({ joao: 7500 }))[0].correction).toEqual({
      paymentIds: ["joao-marina-20"],
      keptCents: 1000,
    });
  });

  it("are as many as it takes when none covers it alone, and only the last one is recorded again", () => {
    const group = withPayments([
      paid("joao", "marina", 2000, 18),
      paid("joao", "marina", 1000, 20),
      paid("joao", "marina", 1000, 21),
    ]);
    expect(guestRefunds(group, "marina", boatFor({ joao: 1500 }))[0].correction).toEqual({
      paymentIds: ["joao-marina-21", "joao-marina-20", "joao-marina-18"],
      keptCents: 1500,
    });
  });

  it("belong to whoever received them, so nobody else can correct what they did not get", () => {
    const group = withPayments([paid("joao", "caio", 4000, 18), paid("joao", "marina", 1000, 20)]);
    const [refund] = guestRefunds(group, "lia", boatFor({ joao: 3000 }));
    expect(refund).toMatchObject({
      refundCents: 2000,
      returns: [{ receiverId: "caio", cents: 2000 }],
      correction: null,
    });
    expect(receiverToAsk([refund], "lia")).toBe("caio");
    expect(guestRefunds(group, "caio", boatFor({ joao: 3000 }))[0]).toMatchObject({
      returns: [{ receiverId: "caio", cents: 2000 }],
      correction: { paymentIds: ["joao-caio-18"], keptCents: 2000 },
    });
  });

  it("are shared by everybody who received from the guest when none of them can cover the refund", () => {
    const before = withPayments([paid("joao", "ana", 5000, 18), paid("joao", "bia", 5000, 20)]);
    const [anas] = guestRefunds(before, "ana", boatFor({ joao: 2000 }));
    expect(anas).toMatchObject({
      refundCents: 8000,
      returns: [
        { receiverId: "ana", cents: 5000 },
        { receiverId: "bia", cents: 3000 },
      ],
      correction: { paymentIds: ["joao-ana-18"], keptCents: 0 },
    });
    expect(receiverToAsk([anas], "ana")).toBe("bia");

    const afterAna = { ...before, balances: [owes("joao", 5000)], payments: [paid("joao", "bia", 5000, 20)] };
    const [left] = guestRefunds(afterAna, "ana", boatFor({ joao: 2000 }));
    expect(left).toMatchObject({ correction: null, returns: [{ receiverId: "bia", cents: 3000 }] });
    const [bias] = guestRefunds(afterAna, "bia", boatFor({ joao: 2000 }));
    expect(bias).toMatchObject({
      returns: [{ receiverId: "bia", cents: 3000 }],
      correction: { paymentIds: ["joao-bia-20"], keptCents: 2000 },
    });
    expect(receiverToAsk([bias], "bia")).toBeUndefined();
  });

  it("come from as few other people as cover what the viewer cannot give back", () => {
    const group = withPayments([
      paid("joao", "ana", 1000, 17),
      paid("joao", "bia", 3000, 18),
      paid("joao", "caio", 2000, 19),
      paid("joao", "caio", 500, 20),
    ]);
    const returnsFor = (left: number) => guestRefunds(group, "ana", boatFor({ joao: left }))[0].returns;
    expect(returnsFor(2500)).toEqual([
      { receiverId: "ana", cents: 1000 },
      { receiverId: "bia", cents: 3000 },
    ]);
    expect(returnsFor(1500)).toEqual([
      { receiverId: "ana", cents: 1000 },
      { receiverId: "caio", cents: 2500 },
      { receiverId: "bia", cents: 1500 },
    ]);
  });

  it("are counted for each guest apart", () => {
    const group = {
      guests: [JOAO, LU],
      balances: [],
      expenseBalances: { boat: [owes("joao", 5000), owes("lu", 5000)] },
      payments: [paid("joao", "marina", 5000, 20), paid("lu", "marina", 5000, 20)],
    };
    expect(
      guestRefunds(group, "marina", boatFor({ joao: 4000, lu: 1000 })).map(({ guestId, refundCents }) => [
        guestId,
        refundCents,
      ]),
    ).toEqual([
      ["joao", 1000],
      ["lu", 4000],
    ]);
  });
});

describe("what goes back beyond what the viewer received", () => {
  /** João paid R$ 50,00 to Ana and R$ 50,00 to Bia, and Ana's bill of R$ 80,00 for him is deleted. */
  const deleted = {
    guests: [JOAO],
    balances: [owes("joao", 0)],
    expenseBalances: { boat: [owes("joao", 8000)] },
    payments: [paid("joao", "ana", 5000, 18), paid("joao", "bia", 5000, 20)],
  };
  const handedBackBy = (viewerId: string) => {
    const refunds = guestRefunds(deleted, viewerId, boatFor({}));
    return {
      beyondReceivedCents: refunds[0].beyondReceivedCents,
      handedBack: agreedCorrections(refunds, viewerId, boatFor({}), NO_DEBTS).handedBack,
    };
  };

  it("is the rest of the refund, for whoever changes the bill", () => {
    expect(handedBackBy("ana")).toEqual({
      beyondReceivedCents: 3000,
      handedBack: [{ guestId: "joao", cents: 3000 }],
    });
  });

  it("is all of it when the viewer received nothing", () => {
    expect(handedBackBy("caio")).toEqual({
      beyondReceivedCents: 8000,
      handedBack: [{ guestId: "joao", cents: 8000 }],
    });
  });

  it("is nothing when the viewer received enough", () => {
    expect(
      agreedCorrections(guestRefunds(paidInFull, "marina", boatFor({})), "marina", boatFor({}), NO_DEBTS).handedBack,
    ).toEqual([]);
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
