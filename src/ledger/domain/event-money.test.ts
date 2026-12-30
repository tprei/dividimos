import { beforeEach, describe, expect, it } from "vitest";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { billMoneyOf, paymentOutcomesOf } from "./event-money";
import type { DecryptedFact, MoneyV1 } from "./facts";
import { foldGroupLedger } from "./fold";

const GROUP = "20000000-0000-0000-0000-000000000001";
const ANA = "00000000-0000-0000-0000-000000000001";
const BIA = "00000000-0000-0000-0000-000000000002";
const CAIO = "00000000-0000-0000-0000-000000000003";
const GIL = "10000000-0000-0000-0000-000000000001";
const DINNER = "30000000-0000-0000-0000-000000000001";
const TAXI = "30000000-0000-0000-0000-000000000002";
const P1 = "40000000-0000-0000-0000-000000000001";
const P2 = "40000000-0000-0000-0000-000000000002";
const AT = "2026-11-02T10:00:00Z";

let seq = 0;
beforeEach(() => {
  seq = 0;
});

function joined(...userIds: string[]): DecryptedFact[] {
  return userIds.map((userId) => ({
    kind: "membership",
    seq: ++seq,
    groupId: GROUP,
    userId,
    change: "accepted",
    createdAt: AT,
  }));
}

function bill(payerId: string, shares: Record<string, number>): MoneyV1 {
  const ids = Object.keys(shares);
  const totalCents = Object.values(shares).reduce((sum, cents) => sum + cents, 0);
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: ids.map((id) =>
      id === GIL ? { kind: "guest", guestId: id, displayName: "Gil" } : { kind: "user", userId: id },
    ),
    shares: Object.values(shares),
    payers: [{ participantIndex: ids.indexOf(payerId), amountCents: totalCents }],
    assignmentRoomId: null,
  };
}

function version(
  expenseId: string,
  versionNo: number,
  money: MoneyV1,
  extra: { lifecycle?: "active" | "deleted"; signatureValid?: boolean; authorId?: string } = {},
): DecryptedFact {
  return {
    kind: "expense_version",
    seq: ++seq,
    groupId: GROUP,
    expenseId,
    versionNo,
    authorId: extra.authorId ?? ANA,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: extra.lifecycle ?? "active",
    participantUserIds: money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
    guestIds: money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
    money,
    moneyJson: encodeMoneyV1(money),
    signatureValid: extra.signatureValid ?? true,
    createdAt: AT,
  };
}

function paid(id: string, fromId: string, toUserId: string, amountCents: number, allowOverpay = false): DecryptedFact {
  return {
    kind: "settlement",
    seq: ++seq,
    groupId: GROUP,
    settlementId: id,
    operationId: id,
    fromKind: fromId === GIL ? "guest" : "user",
    fromId,
    toUserId,
    authorId: toUserId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay,
    money: { v: 1, amountCents, allowOverpay },
    signatureValid: true,
    createdAt: AT,
  };
}

function undone(settlementId: string, authorId: string): DecryptedFact {
  return {
    kind: "settlement_void",
    seq: ++seq,
    groupId: GROUP,
    settlementId,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: AT,
  };
}

describe("billMoneyOf", () => {
  it("keeps each version's own total and says what it replaced", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 500, [BIA]: 500 })),
      version(DINNER, 2, bill(ANA, { [ANA]: 900, [BIA]: 700 })),
    ]);

    expect(billMoneyOf(state, DINNER, 1, BIA)).toEqual({
      totalCents: 1000,
      previousTotalCents: null,
      myShareCents: 500,
      myPaidCents: 0,
      payerIds: [ANA],
      change: null,
    });
    expect(billMoneyOf(state, DINNER, 2, ANA)).toEqual({
      totalCents: 1600,
      previousTotalCents: 1000,
      myShareCents: 900,
      myPaidCents: 1600,
      payerIds: [ANA],
      change: "total",
    });
  });

  it.each([
    ["people", bill(ANA, { [ANA]: 500, [CAIO]: 500 })],
    ["payers", bill(BIA, { [ANA]: 500, [BIA]: 500 })],
    ["shares", bill(ANA, { [ANA]: 400, [BIA]: 600 })],
    ["details", bill(ANA, { [BIA]: 500, [ANA]: 500 })],
  ] as const)("names the %s when the total stays the same", (change, money) => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA, CAIO),
      version(DINNER, 1, bill(ANA, { [ANA]: 500, [BIA]: 500 })),
      version(DINNER, 2, money),
    ]);

    expect(billMoneyOf(state, DINNER, 2, ANA)).toMatchObject({ previousTotalCents: null, change });
  });

  it("compares with the last version that counted, not one the ledger refused", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 500, [BIA]: 500 })),
      version(DINNER, 2, bill(ANA, { [ANA]: 5000, [BIA]: 5000 }), { signatureValid: false }),
      version(DINNER, 3, bill(ANA, { [ANA]: 600, [BIA]: 600 })),
    ]);

    expect(billMoneyOf(state, DINNER, 2, ANA)).toBeNull();
    expect(billMoneyOf(state, DINNER, 3, ANA)).toMatchObject({ totalCents: 1200, previousTotalCents: 1000 });
  });

  it("gives someone outside the bill no part of it", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA, CAIO),
      version(DINNER, 1, bill(ANA, { [ANA]: 500, [BIA]: 500 })),
    ]);

    expect(billMoneyOf(state, DINNER, 1, CAIO)).toMatchObject({ myShareCents: 0, myPaidCents: 0 });
    expect(billMoneyOf(state, TAXI, 1, CAIO)).toBeNull();
  });
});

describe("paymentOutcomesOf", () => {
  it("tells a payment that clears two people from the one that clears the group", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA, CAIO),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000, [CAIO]: 1000 })),
      paid(P1, BIA, ANA, 1000),
      paid(P2, CAIO, ANA, 1000),
    ]);

    expect([...paymentOutcomesOf(state)]).toEqual([
      [P1, "pair"],
      [P2, "group"],
    ]);
  });

  it("leaves out a payment that still left a debt", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000 })),
      paid(P1, BIA, ANA, 400),
    ]);

    expect(paymentOutcomesOf(state).size).toBe(0);
  });

  it("judges a payment by the bills of its own moment", () => {
    const before = [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000 })),
      paid(P1, BIA, ANA, 1000),
    ];
    const state = foldGroupLedger(GROUP, [
      ...before,
      version(DINNER, 2, bill(ANA, { [ANA]: 2000, [BIA]: 2000 })),
      version(TAXI, 1, bill(BIA, { [ANA]: 700, [BIA]: 700 }), { authorId: BIA }),
      paid(P2, BIA, ANA, 100),
    ]);

    expect([...paymentOutcomesOf(state)]).toEqual([[P1, "group"]]);
  });

  it("counts a payment again as a debt once it is undone", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000 })),
      paid(P1, BIA, ANA, 600),
      undone(P1, ANA),
      paid(P2, BIA, ANA, 400),
    ]);

    expect(paymentOutcomesOf(state).size).toBe(0);
  });

  it("clears the group when a deleted bill had already left the balances", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000 })),
      version(TAXI, 1, bill(ANA, { [ANA]: 300, [BIA]: 300 })),
      version(TAXI, 2, bill(ANA, { [ANA]: 300, [BIA]: 300 }), { lifecycle: "deleted" }),
      paid(P1, BIA, ANA, 1000),
    ]);

    expect(paymentOutcomesOf(state).get(P1)).toBe("group");
  });

  it("clears a guest's debt when their share is paid", () => {
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA),
      version(DINNER, 1, bill(ANA, { [ANA]: 1000, [BIA]: 1000, [GIL]: 1000 })),
      paid(P1, GIL, ANA, 1000),
    ]);

    expect([...paymentOutcomesOf(state)]).toEqual([[P1, "pair"]]);
  });

  it("says nothing when an overpayment leaves the payer still owed", () => {
    const DUDA = "00000000-0000-0000-0000-000000000004";
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA, CAIO, DUDA),
      version(DINNER, 1, bill(CAIO, { [CAIO]: 100, [ANA]: 1000, [BIA]: 500 })),
      version(TAXI, 1, bill(DUDA, { [DUDA]: 100, [BIA]: 3500 }), { authorId: DUDA }),
      paid(P1, ANA, CAIO, 5000, true),
    ]);

    expect(state.settlements.get(P1)?.valid).toBe(true);
    expect(paymentOutcomesOf(state).size).toBe(0);
  });

  it("says nothing when a partial payment only reroutes the suggested transfers", () => {
    const DUDA = "00000000-0000-0000-0000-000000000004";
    const state = foldGroupLedger(GROUP, [
      ...joined(ANA, BIA, CAIO, DUDA),
      version(DINNER, 1, bill(CAIO, { [CAIO]: 100, [ANA]: 5000, [BIA]: 1000 })),
      version(TAXI, 1, bill(DUDA, { [DUDA]: 100, [BIA]: 4000 }), { authorId: DUDA }),
      paid(P1, ANA, CAIO, 1000),
    ]);

    expect(paymentOutcomesOf(state).size).toBe(0);
  });
});
