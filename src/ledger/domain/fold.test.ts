import { describe, expect, it } from "vitest";

import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { billMoneyOf } from "./event-money";
import { applyFact, emptyGroupLedgerState, foldGroupLedger } from "./fold";
import { groupSpendingOf, sharedSpendingBetween } from "./group-spending";
import { balancesOf, expenseShareOf, pairwiseEdgesOf, userNetCents } from "./group-balances";
import type { DecryptedFact, DecryptedExpenseVersion, DecryptedSettlement, MoneyV1 } from "./facts";

const GROUP_ID = "20000000-0000-0000-0000-000000000001";
const EXPENSE_ID = "30000000-0000-0000-0000-000000000001";
const SETTLEMENT_ID = "40000000-0000-0000-0000-000000000001";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ALICE = uid(1);
const BRUNO = uid(2);
const CARLA = uid(3);
const GUEST = gid(1);
const CREATED_AT = "2026-11-02T10:00:00Z";

function membership(seq: number, userId: string, change: "invited" | "accepted" | "departed"): DecryptedFact {
  return { kind: "membership", seq, groupId: GROUP_ID, userId, change, createdAt: CREATED_AT };
}

function userMoney(input: {
  users: string[];
  shares: number[];
  payers: { participantIndex: number; amountCents: number }[];
  guests?: { guestId: string; displayName: string; shares: number[] }[];
  totalCents?: number;
}): MoneyV1 {
  const participants: MoneyV1["participants"] = input.users.map((userId) => ({ kind: "user", userId }));
  const shares = [...input.shares];
  for (const guest of input.guests ?? []) {
    participants.push({ kind: "guest", guestId: guest.guestId, displayName: guest.displayName });
    shares.push(...guest.shares);
  }
  const totalCents = input.totalCents ?? shares.reduce((sum, cents) => sum + cents, 0);
  return {
    v: 1,
    expenseType: "itemized",
    totalCents,
    participants,
    shares,
    payers: input.payers,
    assignmentRoomId: null,
  };
}

function versionFact(input: Partial<DecryptedExpenseVersion> & { money: MoneyV1 | null }): DecryptedExpenseVersion {
  const money = input.money;
  return {
    kind: "expense_version",
    seq: input.seq ?? 100,
    groupId: GROUP_ID,
    expenseId: input.expenseId ?? EXPENSE_ID,
    versionNo: input.versionNo ?? 1,
    authorId: input.authorId ?? money?.participants.find((p) => p.kind === "user")?.userId ?? ALICE,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: input.schemaVersion ?? 1,
    lifecycle: input.lifecycle ?? "active",
    participantUserIds:
      input.participantUserIds ??
      (money === null ? [] : money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : []))),
    guestIds:
      input.guestIds ?? money?.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort() ?? [],
    money,
    moneyJson: input.moneyJson ?? (money === null ? null : encodeMoneyV1(money)),
    signatureValid: input.signatureValid ?? true,
    createdAt: CREATED_AT,
  };
}

function settlementFact(input: Partial<DecryptedSettlement>): DecryptedSettlement {
  const money = input.money ?? { v: 1, amountCents: 100, allowOverpay: false };
  return {
    kind: "settlement",
    seq: input.seq ?? 200,
    groupId: GROUP_ID,
    settlementId: input.settlementId ?? SETTLEMENT_ID,
    operationId: input.operationId ?? SETTLEMENT_ID,
    fromKind: input.fromKind ?? "user",
    fromId: input.fromId ?? ALICE,
    toUserId: input.toUserId ?? BRUNO,
    authorId: input.authorId ?? input.fromId ?? ALICE,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: money.allowOverpay,
    money,
    signatureValid: true,
    createdAt: CREATED_AT,
  };
}

describe("balancesOf", () => {
  it("drops zeros, orders users before guests, and merges claimed guests into the claimer", () => {
    const money = userMoney({
      users: [ALICE],
      shares: [0],
      payers: [{ participantIndex: 0, amountCents: 150 }],
      guests: [{ guestId: GUEST, displayName: "Cunhado", shares: [150] }],
    });
    const unclaimed = foldGroupLedger(GROUP_ID, [membership(1, ALICE, "accepted"), versionFact({ seq: 10, money })]);
    expect(balancesOf(unclaimed)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 150 },
      { kind: "guest", participantId: GUEST, netCents: -150 },
    ]);

    const claimed = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, CARLA, "accepted"),
      versionFact({ seq: 10, money }),
      { kind: "guest_claim", seq: 11, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
    ]);
    expect(balancesOf(claimed)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 150 },
      { kind: "user", participantId: CARLA, netCents: -150 },
    ]);
  });

  it("excludes deleted expenses and includes them again after restore", () => {
    const money = userMoney({
      users: [ALICE, BRUNO],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({ seq: 10, money }),
      versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted", money }),
    ]);
    expect(balancesOf(state)).toEqual([]);
    expect(
      balancesOf(
        foldGroupLedger(GROUP_ID, [
          membership(1, ALICE, "accepted"),
          membership(2, BRUNO, "accepted"),
          versionFact({ seq: 10, money }),
          versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted", money }),
          versionFact({ seq: 12, versionNo: 3, lifecycle: "active", money }),
        ]),
      ).length,
    ).toBe(2);
  });

  it("excludes an expense whose latest version has an unknown schema, then re-includes it after a valid one", () => {
    const money = userMoney({
      users: [ALICE, BRUNO],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const unsupported = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({ seq: 10, money }),
      versionFact({ seq: 11, versionNo: 2, money: null, moneyJson: null, schemaVersion: 2 }),
    ]);
    expect(balancesOf(unsupported)).toEqual([]);
    const entry = unsupported.expenses.get(EXPENSE_ID);
    expect(entry?.unsupported).toBe(true);
    expect(entry?.invalidLatest).toBe(false);

    const recovered = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({ seq: 10, money }),
      versionFact({ seq: 11, versionNo: 2, money: null, moneyJson: null, schemaVersion: 2 }),
      versionFact({ seq: 12, versionNo: 3, money }),
    ]);
    expect(balancesOf(recovered)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 50 },
      { kind: "user", participantId: BRUNO, netCents: -50 },
    ]);
  });

  it("shows the last valid version when the latest version is invalid", () => {
    const money = userMoney({
      users: [ALICE, BRUNO],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({ seq: 10, money }),
      versionFact({
        seq: 11,
        versionNo: 2,
        signatureValid: false,
        money: userMoney({
          users: [ALICE, BRUNO],
          shares: [10, 90],
          payers: [{ participantIndex: 0, amountCents: 100 }],
        }),
      }),
    ]);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 50 },
      { kind: "user", participantId: BRUNO, netCents: -50 },
    ]);
    expect(state.expenses.get(EXPENSE_ID)?.invalidLatest).toBe(true);
    expect(state.expenses.get(EXPENSE_ID)?.versions[1]).toMatchObject({ seq: 11, reason: "bad_signature" });
  });
});

describe("userNetCents", () => {
  it("reads only user rows and zero when the user has none", () => {
    const money = userMoney({
      users: [ALICE],
      shares: [0],
      payers: [{ participantIndex: 0, amountCents: 150 }],
      guests: [{ guestId: GUEST, displayName: "Cunhado", shares: [150] }],
    });
    const unclaimed = balancesOf(
      foldGroupLedger(GROUP_ID, [membership(1, ALICE, "accepted"), versionFact({ seq: 10, money })]),
    );
    expect(userNetCents(unclaimed, ALICE)).toBe(150);
    expect(userNetCents(unclaimed, GUEST)).toBe(0);

    const claimed = balancesOf(
      foldGroupLedger(GROUP_ID, [
        membership(1, ALICE, "accepted"),
        membership(2, CARLA, "accepted"),
        versionFact({ seq: 10, money }),
        { kind: "guest_claim", seq: 11, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
      ]),
    );
    expect(userNetCents(claimed, CARLA)).toBe(-150);
    expect(userNetCents([], ALICE)).toBe(0);
  });
});

describe("settlement folds", () => {
  function guestDebtFacts(): DecryptedFact[] {
    const money = userMoney({
      users: [ALICE],
      shares: [0],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      guests: [{ guestId: GUEST, displayName: "Cunhado", shares: [100] }],
    });
    return [membership(1, ALICE, "accepted"), membership(2, CARLA, "accepted"), versionFact({ seq: 10, money })];
  }

  it("moves an unclaimed guest settlement onto a guest row and voiding reverts it", () => {
    const settled = foldGroupLedger(GROUP_ID, [
      ...guestDebtFacts(),
      settlementFact({ seq: 11, fromKind: "guest", fromId: GUEST, toUserId: ALICE, authorId: ALICE }),
    ]);
    expect(balancesOf(settled)).toEqual([]);
    expect(settled.settlements.get(SETTLEMENT_ID)?.valid).toBe(true);

    const voided = foldGroupLedger(GROUP_ID, [
      ...guestDebtFacts(),
      settlementFact({ seq: 11, fromKind: "guest", fromId: GUEST, toUserId: ALICE, authorId: ALICE }),
      {
        kind: "settlement_void",
        seq: 12,
        groupId: GROUP_ID,
        settlementId: SETTLEMENT_ID,
        authorId: ALICE,
        authorGeneration: 1,
        signatureValid: true,
        createdAt: CREATED_AT,
      },
    ]);
    expect(voided.voidVerdicts.get(12)).toEqual({ ok: true });
    expect(voided.settlements.get(SETTLEMENT_ID)).toMatchObject({
      voidSeq: 12,
      voidedAt: CREATED_AT,
      voidedBy: ALICE,
    });
    const rejected = applyFact(settled, {
      kind: "settlement_void",
      seq: 12,
      groupId: GROUP_ID,
      settlementId: SETTLEMENT_ID,
      authorId: ALICE,
      authorGeneration: 1,
      signatureValid: false,
      createdAt: CREATED_AT,
    });
    expect(rejected.voidVerdicts.get(12)).toEqual({ ok: false, reason: "bad_signature" });
    expect(rejected.settlements.get(SETTLEMENT_ID)).toMatchObject({
      voidSeq: null,
      voidedAt: null,
      voidedBy: null,
    });
    expect(balancesOf(rejected)).toEqual(balancesOf(settled));
    expect(balancesOf(voided)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 100 },
      { kind: "guest", participantId: GUEST, netCents: -100 },
    ]);
  });

  it("moves a guest settlement recorded before the claim to the claimer", () => {
    const state = foldGroupLedger(GROUP_ID, [
      ...guestDebtFacts(),
      settlementFact({
        seq: 11,
        fromKind: "guest",
        fromId: GUEST,
        toUserId: ALICE,
        authorId: ALICE,
        money: { v: 1, amountCents: 50, allowOverpay: false },
      }),
      { kind: "guest_claim", seq: 12, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
    ]);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 50 },
      { kind: "user", participantId: CARLA, netCents: -50 },
    ]);
  });

  it("rejects a settlement from a guest after the guest was claimed", () => {
    const state = foldGroupLedger(GROUP_ID, [
      ...guestDebtFacts(),
      { kind: "guest_claim", seq: 11, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
      settlementFact({
        seq: 12,
        fromKind: "guest",
        fromId: GUEST,
        toUserId: ALICE,
        authorId: ALICE,
        money: { v: 1, amountCents: 50, allowOverpay: false },
      }),
    ]);
    expect(state.settlements.get(SETTLEMENT_ID)?.valid).toBe(false);
  });

  it("records invalid settlements without touching the nets", () => {
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      settlementFact({ seq: 10, money: { v: 1, amountCents: 999, allowOverpay: false } }),
    ]);
    expect(state.settlements.get(SETTLEMENT_ID)).toMatchObject({ seq: 10, valid: false, reason: "settlement_overpay" });
    expect(state.rawNets.size).toBe(0);
    expect(balancesOf(state)).toEqual([]);
    expect(pairwiseEdgesOf(state)).toEqual([]);
  });
});

describe("spending projections", () => {
  it("sums shares per participant and keeps every accepted member at zero", () => {
    const money = userMoney({
      users: [ALICE],
      shares: [40],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      guests: [{ guestId: GUEST, displayName: "Cunhado", shares: [60] }],
    });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({ seq: 10, money }),
    ]);
    expect(groupSpendingOf(state)).toEqual({
      totalCents: 100,
      expenseCount: 1,
      participants: [
        { kind: "user", participantId: ALICE, shareCents: 40, paidCents: 100 },
        { kind: "user", participantId: BRUNO, shareCents: 0, paidCents: 0 },
        { kind: "guest", participantId: GUEST, displayName: "Cunhado", shareCents: 60, paidCents: 0 },
      ],
    });
  });

  it("resolves per-expense viewer shares through claims", () => {
    const money = userMoney({
      users: [ALICE],
      shares: [40],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      guests: [{ guestId: GUEST, displayName: "Cunhado", shares: [60] }],
    });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, CARLA, "accepted"),
      versionFact({ seq: 10, money }),
      { kind: "guest_claim", seq: 11, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
    ]);
    expect(expenseShareOf(state, EXPENSE_ID, ALICE)).toEqual({ myShareCents: 40, myPaidCents: 100 });
    expect(expenseShareOf(state, EXPENSE_ID, CARLA)).toEqual({ myShareCents: 60, myPaidCents: 0 });
    expect(expenseShareOf(state, EXPENSE_ID, BRUNO)).toEqual({ myShareCents: 0, myPaidCents: 0 });
    expect(expenseShareOf(state, uid(9), CARLA)).toEqual({ myShareCents: 0, myPaidCents: 0 });
  });

  it("adds up the parts of someone who claimed one guest on each of two bills", () => {
    const otherBill = "30000000-0000-0000-0000-000000000002";
    const billWith = (guestId: string, displayName: string, cents: number) =>
      userMoney({
        users: [ALICE],
        shares: [20],
        payers: [{ participantIndex: 0, amountCents: 20 + cents }],
        guests: [{ guestId, displayName, shares: [cents] }],
      });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, CARLA, "accepted"),
      versionFact({ seq: 10, money: billWith(GUEST, "Ceci", 30) }),
      versionFact({ seq: 11, expenseId: otherBill, money: billWith(gid(2), "Cecília", 50) }),
      { kind: "guest_claim", seq: 12, groupId: GROUP_ID, guestId: GUEST, userId: CARLA, createdAt: CREATED_AT },
      { kind: "guest_claim", seq: 13, groupId: GROUP_ID, guestId: gid(2), userId: CARLA, createdAt: CREATED_AT },
    ]);

    expect(userNetCents(balancesOf(state), CARLA)).toBe(-80);
    expect(expenseShareOf(state, EXPENSE_ID, CARLA)).toEqual({ myShareCents: 30, myPaidCents: 0 });
    expect(billMoneyOf(state, EXPENSE_ID, 1, CARLA)).toMatchObject({ myShareCents: 30, myPaidCents: 0 });
    expect(sharedSpendingBetween(state, ALICE, CARLA)).toMatchObject({ myShareCents: 40, theirShareCents: 80 });
  });
});

describe("fold provenance", () => {
  it("keeps the first version's creation, the head's author and timestamp, and each settlement's time", () => {
    const money = userMoney({
      users: [ALICE, BRUNO],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const state = foldGroupLedger(GROUP_ID, [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      { ...versionFact({ seq: 10, money }), createdAt: "2026-11-02T10:01:00Z" },
      {
        ...settlementFact({
          seq: 11,
          fromId: BRUNO,
          toUserId: ALICE,
          money: { v: 1, amountCents: 50, allowOverpay: false },
        }),
        createdAt: "2026-11-02T10:02:00Z",
      },
      {
        ...versionFact({ seq: 12, versionNo: 2, authorId: BRUNO, lifecycle: "deleted", money }),
        createdAt: "2026-11-02T10:03:00Z",
      },
    ]);
    expect(state.expenses.get(EXPENSE_ID)).toMatchObject({
      creatorId: ALICE,
      createdAt: "2026-11-02T10:01:00Z",
      current: { versionNo: 2, lifecycle: "deleted", authorId: BRUNO, createdAt: "2026-11-02T10:03:00Z" },
    });
    expect(state.settlements.get(SETTLEMENT_ID)).toMatchObject({ valid: true, createdAt: "2026-11-02T10:02:00Z" });
  });
});

describe("bill links", () => {
  it("keeps the link on the payment and leaves the balances as without it", () => {
    const facts: DecryptedFact[] = [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({
        seq: 10,
        money: userMoney({
          users: [ALICE, BRUNO],
          shares: [50, 50],
          payers: [{ participantIndex: 0, amountCents: 100 }],
        }),
      }),
    ];
    const paid = settlementFact({
      seq: 11,
      fromId: BRUNO,
      toUserId: ALICE,
      authorId: BRUNO,
      money: { v: 1, amountCents: 30, allowOverpay: false },
    });

    const linked = foldGroupLedger(GROUP_ID, [...facts, { ...paid, billExpenseId: EXPENSE_ID }]);
    const plain = foldGroupLedger(GROUP_ID, [...facts, paid]);

    expect(linked.settlements.get(SETTLEMENT_ID)?.billExpenseId).toBe(EXPENSE_ID);
    expect(linked.rawNets).toEqual(plain.rawNets);
    expect(balancesOf(linked)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 20 },
      { kind: "user", participantId: BRUNO, netCents: -20 },
    ]);
  });
});

describe("incremental fold", () => {
  it("matches a one-shot fold and rejects seq regressions", () => {
    const facts: DecryptedFact[] = [
      membership(1, ALICE, "accepted"),
      membership(2, BRUNO, "accepted"),
      versionFact({
        seq: 10,
        money: userMoney({
          users: [ALICE, BRUNO],
          shares: [50, 50],
          payers: [{ participantIndex: 0, amountCents: 100 }],
        }),
      }),
      settlementFact({
        seq: 11,
        fromId: BRUNO,
        toUserId: ALICE,
        authorId: BRUNO,
        money: { v: 1, amountCents: 50, allowOverpay: false },
      }),
    ];
    let incremental = emptyGroupLedgerState(GROUP_ID);
    for (const fact of facts) {
      incremental = applyFact(incremental, fact);
    }
    const oneShot = foldGroupLedger(GROUP_ID, facts);
    expect(incremental).toEqual(oneShot);
    expect(balancesOf(oneShot)).toEqual([]);
    expect(() => applyFact(oneShot, settlementFact({ seq: 11 }))).toThrow(RangeError);
  });
});
