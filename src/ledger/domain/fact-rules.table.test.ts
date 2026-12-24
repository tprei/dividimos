import { beforeEach, describe, expect, it } from "vitest";
import { decodeMoneyV1, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger } from "./fold";
import { balancesOf, expenseShareOf, pairwiseEdgesOf } from "./group-balances";
import type {
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  MoneyV1,
} from "./facts";

const GROUP = "20000000-0000-0000-0000-000000000001";
const OTHER_GROUP = "20000000-0000-0000-0000-000000000002";
const ROOM = "50000000-0000-0000-0000-000000000001";
const id = (prefix: string, n: number): string => `${prefix}-0000-0000-0000-${String(n).padStart(12, "0")}`;
const user = (n: number): string => id("00000000", n);
const guest = (n: number): string => id("10000000", n);
const expense = (n: number): string => id("30000000", n);
const settlementId = (n: number): string => id("40000000", n);
const [A, B, C, D, M] = [user(1), user(2), user(3), user(4), user(5)];

type Part = { u: string } | { g: string };

let seq = 0;
beforeEach(() => {
  seq = 0;
});

function member(userId: string, change: "invited" | "accepted" | "departed"): DecryptedFact {
  seq += 1;
  return { kind: "membership", seq, groupId: GROUP, userId, change, createdAt: "2026-11-02T10:00:00Z" };
}

function claim(guestId: string, userId: string): DecryptedFact {
  seq += 1;
  return { kind: "guest_claim", seq, groupId: GROUP, guestId, userId, createdAt: "2026-11-02T10:00:00Z" };
}

function money(parts: Part[], shares: number[], payers: [number, number][]): MoneyV1 {
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents: shares.reduce((sum, share) => sum + share, 0),
    participants: parts.map((part) =>
      "u" in part ? { kind: "user", userId: part.u } : { kind: "guest", guestId: part.g, displayName: "Convidado" },
    ),
    shares,
    payers: payers.map(([participantIndex, amountCents]) => ({ participantIndex, amountCents })),
    assignmentRoomId: null,
  };
}

function version(
  expenseId: string,
  versionNo: number,
  authorId: string,
  value: MoneyV1,
  extra: Partial<DecryptedExpenseVersion> = {},
): DecryptedExpenseVersion {
  seq += 1;
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP,
    expenseId,
    versionNo,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: value.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
    guestIds: value.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
    money: value,
    moneyJson: encodeMoneyV1(value),
    signatureValid: true,
    createdAt: "2026-11-02T10:00:00Z",
    ...extra,
  };
}

function settle(input: {
  id: string;
  from: string;
  to: string;
  author: string;
  amountCents: number;
  fromKind?: "user" | "guest";
  allowOverpay?: boolean;
  signatureValid?: boolean;
}): DecryptedSettlement {
  seq += 1;
  return {
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId: input.id,
    operationId: input.id,
    fromKind: input.fromKind ?? "user",
    fromId: input.from,
    toUserId: input.to,
    authorId: input.author,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: input.allowOverpay ?? false,
    money: { v: 1, amountCents: input.amountCents, allowOverpay: input.allowOverpay ?? false },
    signatureValid: input.signatureValid ?? true,
    createdAt: "2026-11-02T10:00:00Z",
  };
}

function voidOf(id: string, authorId: string): DecryptedFact {
  seq += 1;
  return {
    kind: "settlement_void",
    seq,
    groupId: GROUP,
    settlementId: id,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: "2026-11-02T10:00:00Z",
  };
}

const aPaysForAAndB = (): MoneyV1 => money([{ u: A }, { u: B }], [500, 500], [[0, 1000]]);

describe("settlement voids", () => {
  it("ignores a void of an invalid settlement and keeps the debt cap", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB()),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 600 }),
      voidOf(settlementId(1), A),
      settle({ id: settlementId(2), from: B, to: A, author: B, amountCents: 1100 }),
    ]);
    expect(state.settlements.get(settlementId(1))?.voided).toBe(false);
    expect(state.settlements.get(settlementId(2))?.valid).toBe(false);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: A, netCents: 500 },
      { kind: "user", participantId: B, netCents: -500 },
    ]);
  });

  it("keeps the first settlement when a second fact reuses its id", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB()),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 500 }),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 1, signatureValid: false }),
    ]);
    expect(state.settlements.get(settlementId(1))?.amountCents).toBe(500);
    expect(balancesOf(state)).toEqual([]);
  });

  it("refuses voids that move a departed member and voids by a departed author", () => {
    const shared = (): DecryptedFact[] => [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB()),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 500 }),
    ];
    const creditorLeft = foldGroupLedger(GROUP, [...shared(), member(A, "departed"), voidOf(settlementId(1), B)]);
    expect(creditorLeft.settlements.get(settlementId(1))?.voided).toBe(false);
    seq = 0;
    const debtorLeft = foldGroupLedger(GROUP, [...shared(), member(B, "departed"), voidOf(settlementId(1), B)]);
    expect(debtorLeft.settlements.get(settlementId(1))?.voided).toBe(false);
  });

  it("rejects self-settlements", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      settle({ id: settlementId(1), from: A, to: A, author: A, amountCents: 700, allowOverpay: true }),
    ]);
    expect(state.settlements.get(settlementId(1))?.valid).toBe(false);
    expect(pairwiseEdgesOf(state)).toEqual([]);
  });
});

describe("expense anchors", () => {
  it("lets nobody build on an invalid version 1", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, M, money([{ u: A }, { u: B }], [0, 1000], [[0, 1000]])),
      version(expense(1), 2, M, money([{ u: A }, { u: B }], [0, 1000], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions.map((v) => v.valid)).toEqual([false, false]);
    expect(balancesOf(state)).toEqual([]);
  });

  it("never anchors the room lock on a forged version 1", () => {
    const roomMoney: MoneyV1 = { ...aPaysForAAndB(), expenseType: "itemized", assignmentRoomId: ROOM };
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, B, roomMoney, { signatureValid: false }),
      version(expense(1), 2, A, aPaysForAAndB()),
    ]);
    expect(state.expenses.get(expense(1))?.creatorId).toBeNull();
  });

  it("rejects an expense created deleted and a room id added after version 1", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB(), { lifecycle: "deleted" }),
      version(expense(2), 1, A, aPaysForAAndB()),
      version(expense(2), 2, B, { ...aPaysForAAndB(), expenseType: "itemized", assignmentRoomId: ROOM }),
    ]);
    expect(state.expenses.get(expense(1))?.versions[0]?.valid).toBe(false);
    expect(state.expenses.get(expense(2))?.versions.map((v) => v.valid)).toEqual([true, false]);
  });

  it("keeps version numbering on the server slot after a duplicate", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB()),
      version(expense(1), 2, A, aPaysForAAndB(), { signatureValid: false }),
      version(expense(1), 2, A, money([{ u: A }, { u: B }], [0, 1000], [[0, 1000]])),
      version(expense(1), 3, A, money([{ u: A }, { u: B }], [0, 1000], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions.map((v) => v.valid)).toEqual([true, false, false, true]);
  });

  it("ignores facts addressed to another group", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      { ...version(expense(1), 1, A, aPaysForAAndB()), groupId: OTHER_GROUP },
    ]);
    expect(balancesOf(state)).toEqual([]);
  });
});

describe("guests", () => {
  it("rejects a guest id minted by another expense even after a claim", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [500, 500], [[0, 1000]])),
      claim(guest(1), B),
      version(expense(2), 1, M, money([{ u: M }, { g: guest(1) }], [0, 5000], [[0, 5000]])),
    ]);
    expect(state.expenses.get(expense(2))?.versions[0]?.valid).toBe(false);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: A, netCents: 500 },
      { kind: "user", participantId: B, netCents: -500 },
    ]);
  });

  it("rejects a guest id that equals a member's user id", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: B }], [0, 1000], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions[0]?.valid).toBe(false);
  });

  it("ignores a claim by someone already in the guest's expense", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { u: B }, { g: guest(1) }], [300, 300, 400], [[0, 1000]])),
      claim(guest(1), B),
    ]);
    expect(state.guestClaims.has(guest(1))).toBe(false);
    expect(expenseShareOf(state, expense(1), B)).toEqual({ myShareCents: 300, myPaidCents: 0 });
  });

  it("rejects a settlement from a claimed guest but lets the claimer void an earlier one", () => {
    const earlier = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [0, 1000], [[0, 1000]])),
      settle({ id: settlementId(1), from: guest(1), fromKind: "guest", to: A, author: A, amountCents: 1000 }),
      claim(guest(1), B),
      voidOf(settlementId(1), B),
    ]);
    expect(earlier.settlements.get(settlementId(1))?.voided).toBe(true);
    seq = 0;
    const later = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [0, 1000], [[0, 1000]])),
      claim(guest(1), B),
      settle({ id: settlementId(1), from: guest(1), fromKind: "guest", to: A, author: A, amountCents: 1000 }),
    ]);
    expect(later.settlements.get(settlementId(1))?.valid).toBe(false);
  });
});

describe("former members", () => {
  it("keeps a departed then re-invited member frozen", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(D, "accepted"),
      member(D, "departed"),
      member(D, "invited"),
      version(expense(1), 1, A, money([{ u: A }, { u: D }], [0, 1000], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions[0]?.valid).toBe(false);
  });

  it("freezes a departed member's claimed guest", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(D, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [500, 500], [[0, 1000]])),
      claim(guest(1), D),
      settle({ id: settlementId(1), from: D, to: A, author: D, amountCents: 500 }),
      member(D, "departed"),
      version(expense(1), 2, A, money([{ u: A }, { g: guest(1) }], [100, 900], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions.map((v) => v.valid)).toEqual([true, false]);
  });

  it("allows edits that leave a departed member's net untouched", () => {
    const original = money([{ u: A }, { u: B }, { u: D }], [500, 500, 0], [[0, 1000]]);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(D, "accepted"),
      version(expense(1), 1, A, original),
      member(D, "departed"),
      version(expense(1), 2, A, money([{ u: A }, { u: B }, { u: D }], [400, 600, 0], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions.map((v) => v.valid)).toEqual([true, true]);
  });
});

describe("unsupported schema", () => {
  it("keeps validation nets equal to the displayed nets", () => {
    const debt = money([{ u: A }, { u: B }], [0, 1000], [[0, 1000]]);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, debt),
      version(expense(1), 2, A, debt, { schemaVersion: 2, money: null, moneyJson: null }),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 1000 }),
    ]);
    expect(state.settlements.get(settlementId(1))?.valid).toBe(false);
    expect(balancesOf(state)).toEqual([]);
  });

  it("treats a non-1 schema version as unsupported even with decoded money", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, aPaysForAAndB(), { schemaVersion: 2 }),
    ]);
    expect(state.expenses.get(expense(1))?.unsupported).toBe(true);
    expect(balancesOf(state)).toEqual([]);
  });
});

describe("canonical money JSON", () => {
  it("rejects every non-canonical spelling of valid money", () => {
    const canonical = encodeMoneyV1(money([{ u: A }], [1000], [[0, 1000]]));
    expect(decodeMoneyV1(canonical).ok).toBe(true);
    const spellings = [
      canonical.replace('"totalCents":1000', '"totalCents":1e3'),
      canonical.replace('"totalCents":1000', '"totalCents":1000.0'),
      canonical.replace('{"v":1,', '{"v":1,"v":1,'),
      canonical.replace('"v":1', '"v":1 '),
      canonical.replace('"kind":"user"', '"kind":"\\u0075ser"'),
    ];
    for (const spelling of spellings) expect(decodeMoneyV1(spelling).ok).toBe(false);
  });
});

describe("participant distinctness", () => {
  it("rejects money that lists one id as both a user and a guest", () => {
    const json = encodeMoneyV1(money([{ u: A }, { g: A }], [500, 500], [[0, 1000]]));
    expect(decodeMoneyV1(json).ok).toBe(false);
  });
});

describe("claim attribution", () => {
  it("merges a valid claim into the claimer in balances", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(C, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [0, 1000], [[0, 1000]])),
      claim(guest(1), C),
    ]);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: A, netCents: 1000 },
      { kind: "user", participantId: C, netCents: -1000 },
    ]);
  });
});
