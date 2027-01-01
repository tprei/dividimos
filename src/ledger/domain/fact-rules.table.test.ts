import { beforeEach, describe, expect, it } from "vitest";
import { decodeMoneyV1, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type GroupLedgerState } from "./fold";
import { balancesOf, expenseShareOf, pairwiseEdgesOf } from "./group-balances";
import { checkNewExpenseVersion } from "./new-fact-rules";
import type { DecryptedExpenseVersion, DecryptedFact, DecryptedSettlement, MoneyV1 } from "./facts";
import { moneyV1, expenseFact, settlementFact, voidFact } from "@/test/fact-fixtures";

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
  return moneyV1({
    totalCents: shares.reduce((sum, share) => sum + share, 0),
    participants: parts.map((part) =>
      "u" in part ? { kind: "user", userId: part.u } : { kind: "guest", guestId: part.g, displayName: "Convidado" },
    ),
    shares,
    payers: payers.map(([participantIndex, amountCents]) => ({ participantIndex, amountCents })),
  });
}

function version(
  expenseId: string,
  versionNo: number,
  authorId: string,
  value: MoneyV1,
  extra: Partial<DecryptedExpenseVersion> = {},
): DecryptedExpenseVersion {
  seq += 1;
  return expenseFact({
    seq,
    groupId: GROUP,
    expenseId,
    versionNo,
    authorId,
    participantUserIds: value.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
    guestIds: value.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
    money: value,
    createdAt: "2026-11-02T10:00:00Z",
    ...extra,
  });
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
  return settlementFact({
    seq,
    groupId: GROUP,
    settlementId: input.id,
    fromKind: input.fromKind ?? "user",
    fromId: input.from,
    toUserId: input.to,
    authorId: input.author,
    allowOverpay: input.allowOverpay ?? false,
    amountCents: input.amountCents,
    signatureValid: input.signatureValid ?? true,
    createdAt: "2026-11-02T10:00:00Z",
  });
}

function voidOf(id: string, authorId: string): DecryptedFact {
  seq += 1;
  return voidFact({ seq, groupId: GROUP, settlementId: id, authorId, createdAt: "2026-11-02T10:00:00Z" });
}

const aPaysForAAndB = (): MoneyV1 => money([{ u: A }, { u: B }], [500, 500], [[0, 1000]]);
const half = money([{ u: A }, { g: guest(1) }], [500, 500], [[0, 1000]]);

const reasons = (state: GroupLedgerState, expenseId: string) =>
  state.expenses.get(expenseId)?.versions.map(({ reason }) => reason);

/** Why this device would not write the version on top of these facts, although a signed one like it counts. */
function refusalToWrite(facts: readonly DecryptedFact[], fact: DecryptedExpenseVersion): string | null {
  const state = foldGroupLedger(GROUP, facts);
  expect(foldGroupLedger(GROUP, [...facts, fact]).expenses.get(fact.expenseId)?.invalidLatest).toBe(false);
  const verdict = checkNewExpenseVersion(state, fact);
  return verdict.ok ? null : verdict.reason;
}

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
  it("adds up what a guest owes on every bill, and moves all of it to whoever claims them", () => {
    const facts = [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [500, 500], [[0, 1000]])),
      version(expense(2), 1, B, money([{ u: B }, { g: guest(1) }], [100, 200], [[0, 300]])),
      version(expense(1), 2, A, money([{ u: A }, { g: guest(1) }], [400, 600], [[0, 1000]])),
    ];
    expect(balancesOf(foldGroupLedger(GROUP, facts))).toEqual([
      { kind: "user", participantId: A, netCents: 600 },
      { kind: "user", participantId: B, netCents: 200 },
      { kind: "guest", participantId: guest(1), netCents: -800 },
    ]);
    const claimed = foldGroupLedger(GROUP, [...facts, member(M, "accepted"), claim(guest(1), M)]);
    expect(balancesOf(claimed)).toEqual([
      { kind: "user", participantId: A, netCents: 600 },
      { kind: "user", participantId: B, netCents: 200 },
      { kind: "user", participantId: M, netCents: -800 },
    ]);
    expect(expenseShareOf(claimed, expense(2), M)).toEqual({ myShareCents: 200, myPaidCents: 0 });
  });

  it("writes whoever claimed a guest on other bills by account, never by the guest", () => {
    const withGuest = money([{ u: A }, { g: guest(1) }], [300, 700], [[0, 1000]]);
    const facts = [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, half),
      version(expense(2), 1, A, money([{ u: A }], [1000], [[0, 1000]])),
      claim(guest(1), M),
    ];
    expect(refusalToWrite(facts, version(expense(2), 2, A, withGuest))).toBe("guest_already_claimed");
    expect(refusalToWrite(facts, version(expense(3), 1, A, withGuest))).toBe("guest_already_claimed");
    expect(refusalToWrite(facts, version(expense(1), 2, A, withGuest))).toBeNull();
    const byAccount = [...facts, version(expense(1), 2, A, money([{ u: A }, { u: M }], [300, 700], [[0, 1000]]))];
    expect(refusalToWrite(byAccount, version(expense(1), 3, A, withGuest))).toBe("guest_already_claimed");
  });

  it("counts a signed bill that lists a claimed guest for whoever claimed them", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, half),
      claim(guest(1), M),
      version(expense(2), 1, A, money([{ u: A }, { g: guest(1) }], [300, 700], [[0, 1000]])),
    ]);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: A, netCents: 1200 },
      { kind: "user", participantId: M, netCents: -1200 },
    ]);
  });

  it("lets whoever claimed a guest change, delete and restore the bills from before, and be owed on them", () => {
    const before = money([{ u: A }, { g: guest(1) }], [500, 500], [[0, 1000]]);
    const paidByM = money([{ u: A }, { u: M }], [500, 500], [[1, 1000]]);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, before),
      version(expense(1), 2, M, before),
      claim(guest(1), M),
      version(expense(1), 3, M, before, { lifecycle: "deleted" }),
      version(expense(1), 4, M, before),
      version(expense(1), 5, M, paidByM),
    ]);
    expect(reasons(state, expense(1))).toEqual([null, "editor_not_allowed", null, null, null]);
    expect(balancesOf(state)).toEqual([
      { kind: "user", participantId: A, netCents: -500 },
      { kind: "user", participantId: M, netCents: 500 },
    ]);
  });

  it("keeps whoever claimed a guest on the bill after they leave, and asks them back to restore it", () => {
    const deleted = [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, half),
      claim(guest(1), M),
      version(expense(1), 2, A, half, { lifecycle: "deleted" }),
    ];
    const restored = version(expense(1), 3, A, half);
    const gone = checkNewExpenseVersion(foldGroupLedger(GROUP, [...deleted, member(M, "departed")]), restored);
    expect(gone).toEqual({ ok: false, reason: "restore_participant_not_accepted" });
    expect(checkNewExpenseVersion(foldGroupLedger(GROUP, deleted), restored)).toEqual({ ok: true });

    const left = [...deleted, restored, member(M, "departed")];
    const byAccount = version(expense(1), 4, A, money([{ u: A }, { u: M }], [500, 500], [[0, 1000]]));
    expect(refusalToWrite(left, byAccount)).toBeNull();
  });

  it("gives the same reason for an account that left as for somebody who claimed a guest and left", () => {
    const byAccount = money([{ u: A }, { u: M }], [500, 500], [[0, 1000]]);
    const gone = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, byAccount),
      version(expense(1), 2, A, byAccount, { lifecycle: "deleted" }),
      member(M, "departed"),
    ]);
    expect(checkNewExpenseVersion(gone, version(expense(1), 3, A, byAccount))).toEqual({
      ok: false,
      reason: "restore_participant_not_accepted",
    });
  });

  it("never writes somebody twice, as an account and as the guest they claimed", () => {
    const [ana, bia] = [guest(1), guest(2)];
    const withBoth = money([{ u: A }, { u: M }, { g: ana }], [200, 400, 400], [[0, 1000]]);
    const facts = [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, withBoth),
      version(expense(1), 2, A, withBoth, { lifecycle: "deleted" }),
      version(expense(2), 1, A, money([{ u: A }, { g: ana }, { g: bia }], [200, 400, 400], [[0, 1000]])),
      claim(ana, M),
    ];
    const addedAgain = money([{ u: A }, { u: M }, { g: ana }], [300, 300, 400], [[0, 1000]]);
    expect(refusalToWrite(facts, version(expense(2), 2, A, addedAgain))).toBe("person_listed_twice");
    // The bill is put back exactly as it was signed, and both places are the same person's.
    expect(refusalToWrite(facts, version(expense(1), 3, A, withBoth))).toBeNull();
  });

  it.each<[string, () => DecryptedExpenseVersion]>([
    [
      "lowering their part",
      () => version(expense(1), 2, A, money([{ u: A }, { g: guest(1) }], [701, 299], [[0, 1000]])),
    ],
    ["removing them", () => version(expense(1), 2, A, money([{ u: A }], [1000], [[0, 1000]]))],
    ["deleting the bill", () => version(expense(1), 2, A, half, { lifecycle: "deleted" })],
  ])("refuses %s while that would leave a guest with money to receive", (_change, change) => {
    const paid = [
      member(A, "accepted"),
      version(expense(1), 1, A, half),
      version(expense(2), 1, A, money([{ u: A }, { g: guest(1) }], [900, 100], [[0, 1000]])),
      settle({ id: settlementId(1), from: guest(1), fromKind: "guest", to: A, author: A, amountCents: 400 }),
    ];
    expect(refusalToWrite(paid, change())).toBe("guest_would_be_owed");
    expect(refusalToWrite([...paid, voidOf(settlementId(1), A)], change())).toBeNull();
    expect(refusalToWrite([...paid, member(M, "accepted"), claim(guest(1), M)], change())).toBeNull();
  });

  it("still lets a guest's bill change as far as what they paid", () => {
    const paid = [
      member(A, "accepted"),
      version(expense(1), 1, A, half),
      version(expense(2), 1, A, money([{ u: A }, { g: guest(1) }], [900, 100], [[0, 1000]])),
      settle({ id: settlementId(1), from: guest(1), fromKind: "guest", to: A, author: A, amountCents: 400 }),
    ];
    const lowered = version(expense(1), 2, A, money([{ u: A }, { g: guest(1) }], [700, 300], [[0, 1000]]));
    expect(refusalToWrite(paid, lowered)).toBeNull();
    expect(balancesOf(foldGroupLedger(GROUP, [...paid, lowered]))).toEqual([]);
    const tooLow = version(expense(2), 2, A, money([{ u: A }, { g: guest(1) }], [901, 99], [[0, 1000]]));
    expect(refusalToWrite([...paid, lowered], tooLow)).toBe("guest_would_be_owed");
  });

  it("rejects a guest id that equals a member's user id", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: B }], [0, 1000], [[0, 1000]])),
    ]);
    expect(state.expenses.get(expense(1))?.versions[0]?.valid).toBe(false);
  });

  it("ignores a claim by someone already on any of the guest's bills", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: guest(1) }], [600, 400], [[0, 1000]])),
      version(expense(2), 1, A, money([{ u: A }, { u: B }, { g: guest(1) }], [300, 300, 400], [[0, 1000]])),
      claim(guest(1), B),
    ]);
    expect(state.guestClaims.has(guest(1))).toBe(false);
    expect(expenseShareOf(state, expense(2), B)).toEqual({ myShareCents: 300, myPaidCents: 0 });
  });

  it("only lets a guest be claimed while an active bill lists them", () => {
    const facts = [
      member(A, "accepted"),
      member(M, "accepted"),
      version(expense(1), 1, A, half),
      version(expense(1), 2, A, half, { lifecycle: "deleted" }),
      claim(guest(1), M),
    ];
    const gone = foldGroupLedger(GROUP, facts);
    expect(gone.guestClaims.size).toBe(0);
    const back = foldGroupLedger(GROUP, [...facts, version(expense(2), 1, A, half), claim(guest(1), M)]);
    expect([...back.guestClaims]).toEqual([[guest(1), M]]);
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

  it("still puts a guest on a new bill while what they paid for cannot be read", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      version(expense(1), 1, A, half),
      settle({ id: settlementId(1), from: guest(1), fromKind: "guest", to: A, author: A, amountCents: 500 }),
      version(expense(1), 2, A, half, { schemaVersion: 2, money: null, moneyJson: null }),
      version(expense(2), 1, A, money([{ u: A }, { g: guest(1) }], [900, 100], [[0, 1000]])),
    ]);
    expect(reasons(state, expense(2))).toEqual([null]);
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
