import { beforeEach, describe, expect, it } from "vitest";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "./facts";
import { foldGroupLedger, type GroupLedgerState } from "./fold";
import { balancesOf } from "./group-balances";

/**
 * What the app recorded while each guest belonged to one bill. Every amount here is what that app showed, so this file
 * passes on it unchanged. A phone that updates reads its whole history again, and must reach the same balances.
 */
const GROUP = "20000000-0000-0000-0000-000000000001";
const id = (prefix: string, n: number): string => `${prefix}-0000-0000-0000-${String(n).padStart(12, "0")}`;
const [ANA, BRUNO, CARLA] = [1, 2, 3].map((n) => id("00000000", n));
const [JOAO, LU] = [1, 2].map((n) => id("10000000", n));
const DINNER = id("30000000", 1);
const WRITTEN_AT = "2026-11-02T10:00:00Z";

type Part = { user: string } | { guest: string };

let seq = 0;
beforeEach(() => {
  seq = 0;
});

function member(userId: string, change: "accepted" | "departed" = "accepted"): DecryptedFact {
  seq += 1;
  return { kind: "membership", seq, groupId: GROUP, userId, change, createdAt: WRITTEN_AT };
}

function claim(guestId: string, userId: string): DecryptedFact {
  seq += 1;
  return { kind: "guest_claim", seq, groupId: GROUP, guestId, userId, createdAt: WRITTEN_AT };
}

/** Ana pays the whole bill unless told otherwise. */
function dinner(versionNo: number, parts: [Part, number][], extra: Partial<DecryptedExpenseVersion> = {}) {
  seq += 1;
  const totalCents = parts.reduce((sum, [, cents]) => sum + cents, 0);
  const money: MoneyV1 = {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: parts.map(([part]) =>
      "user" in part
        ? { kind: "user", userId: part.user }
        : { kind: "guest", guestId: part.guest, displayName: "Convidado" },
    ),
    shares: parts.map(([, cents]) => cents),
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    assignmentRoomId: null,
  };
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP,
    expenseId: DINNER,
    versionNo,
    authorId: ANA,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: parts.flatMap(([part]) => ("user" in part ? [part.user] : [])).sort(),
    guestIds: parts.flatMap(([part]) => ("guest" in part ? [part.guest] : [])).sort(),
    money,
    moneyJson: encodeMoneyV1(money),
    signatureValid: true,
    createdAt: WRITTEN_AT,
    ...extra,
  } satisfies DecryptedExpenseVersion;
}

function received(guestId: string, toUserId: string, amountCents: number, allowOverpay = false): DecryptedFact {
  seq += 1;
  return {
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId: id("40000000", seq),
    operationId: id("40000000", seq),
    fromKind: "guest",
    fromId: guestId,
    toUserId,
    authorId: toUserId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay,
    money: { v: 1, amountCents, allowOverpay },
    signatureValid: true,
    createdAt: WRITTEN_AT,
  };
}

function netsOf(state: GroupLedgerState): Record<string, number> {
  return Object.fromEntries(balancesOf(state).map(({ participantId, netCents }) => [participantId, netCents]));
}

function refusedIn(state: GroupLedgerState): number {
  const versions = [...state.expenses.values()].flatMap((expense) => expense.versions.filter(({ valid }) => !valid));
  return versions.length + [...state.settlements.values()].filter(({ valid }) => !valid).length;
}

describe("a history from before guests belonged to the group", () => {
  it("keeps what a guest paid above their debt", () => {
    const state = foldGroupLedger(GROUP, [
      member(ANA),
      dinner(1, [
        [{ user: ANA }, 10000],
        [{ guest: JOAO }, 10000],
      ]),
      received(JOAO, ANA, 12000, true),
    ]);

    expect(refusedIn(state)).toBe(0);
    expect(netsOf(state)).toEqual({ [ANA]: -2000, [JOAO]: 2000 });
  });

  it("keeps a paid bill as low as it was made", () => {
    const state = foldGroupLedger(GROUP, [
      member(ANA),
      dinner(1, [
        [{ user: ANA }, 10000],
        [{ guest: JOAO }, 10000],
      ]),
      received(JOAO, ANA, 10000),
      dinner(2, [
        [{ user: ANA }, 4000],
        [{ guest: JOAO }, 4000],
      ]),
    ]);

    expect(refusedIn(state)).toBe(0);
    expect(netsOf(state)).toEqual({ [ANA]: -6000, [JOAO]: 6000 });
  });

  it("keeps a paid bill deleted, and restored", () => {
    const bill: [Part, number][] = [
      [{ user: ANA }, 10000],
      [{ guest: JOAO }, 10000],
    ];
    const deleted = [
      member(ANA),
      dinner(1, bill),
      received(JOAO, ANA, 10000),
      dinner(2, bill, { lifecycle: "deleted" }),
    ];

    expect(netsOf(foldGroupLedger(GROUP, deleted))).toEqual({ [ANA]: -10000, [JOAO]: 10000 });
    const restored = foldGroupLedger(GROUP, [...deleted, dinner(3, bill)]);
    expect(refusedIn(restored)).toBe(0);
    expect(netsOf(restored)).toEqual({});
  });

  it("keeps both guests of one bill with the account that claimed them", () => {
    const bill: [Part, number][] = [
      [{ user: ANA }, 3000],
      [{ guest: JOAO }, 3000],
      [{ guest: LU }, 5000],
    ];
    const claimed = [member(ANA), dinner(1, bill), member(CARLA), claim(JOAO, CARLA), claim(LU, CARLA)];
    expect(netsOf(foldGroupLedger(GROUP, claimed))).toEqual({ [ANA]: 8000, [CARLA]: -8000 });

    const edited = foldGroupLedger(GROUP, [
      ...claimed,
      dinner(2, [
        [{ user: ANA }, 3000],
        [{ guest: JOAO }, 3000],
        [{ guest: LU }, 6000],
      ]),
    ]);
    expect(refusedIn(edited)).toBe(0);
    expect(netsOf(edited)).toEqual({ [ANA]: 9000, [CARLA]: -9000 });
  });

  it("keeps whoever claimed a guest and was also added by account", () => {
    const state = foldGroupLedger(GROUP, [
      member(ANA),
      dinner(1, [
        [{ user: ANA }, 3000],
        [{ guest: JOAO }, 3000],
      ]),
      member(CARLA),
      claim(JOAO, CARLA),
      dinner(2, [
        [{ user: ANA }, 3000],
        [{ guest: JOAO }, 3000],
        [{ user: CARLA }, 1000],
      ]),
    ]);

    expect(refusedIn(state)).toBe(0);
    expect(netsOf(state)).toEqual({ [ANA]: 4000, [CARLA]: -4000 });
  });

  it("keeps a claimed guest who left a bill and came back to it", () => {
    const withJoao: [Part, number][] = [
      [{ user: ANA }, 3000],
      [{ guest: JOAO }, 3000],
    ];
    const state = foldGroupLedger(GROUP, [
      member(ANA),
      member(BRUNO),
      dinner(1, withJoao),
      member(CARLA),
      claim(JOAO, CARLA),
      dinner(2, [
        [{ user: ANA }, 3000],
        [{ user: BRUNO }, 3000],
      ]),
      dinner(3, withJoao),
    ]);

    expect(refusedIn(state)).toBe(0);
    expect(netsOf(state)).toEqual({ [ANA]: 3000, [CARLA]: -3000 });
  });
});
