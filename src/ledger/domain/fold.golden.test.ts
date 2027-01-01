import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { FOLD_VERSION } from "@/ledger/infrastructure/ledger-cache";
import { type GroupLedgerState, applyFact, applyFacts, emptyGroupLedgerState, foldGroupLedger } from "./fold";
import { balancesOf } from "./group-balances";
import type { DecryptedFact, MoneyV1 } from "./facts";
import { type FactValidation, validateGuestClaim } from "./fact-rules";

const GROUP_ID = "20000000-0000-0000-0000-000000000001";
const PROJECTION_SHA256 = "2e3171f9544daac1e051498800675e3da75a9e40d0565129f3d3b344b9d81d78";

const pad = (n: number): string => String(n).padStart(12, "0");
const uid = (n: number): string => `00000000-0000-0000-0000-${pad(n)}`;
const xid = (n: number): string => `30000000-0000-0000-0000-${pad(n)}`;
const sid = (n: number): string => `40000000-0000-0000-0000-${pad(n)}`;
const stamp = (seq: number): string => `2026-11-02T10:${String(seq).padStart(2, "0")}:00Z`;

const ALICE = uid(1);
const BRUNO = uid(2);
const CARLA = uid(3);
const DANI = uid(4);
const GIL = "10000000-0000-0000-0000-000000000001";
const GUS = "10000000-0000-0000-0000-000000000002";
const EXP1 = xid(1);
const EXP2 = xid(2);
const EXP3 = xid(3);
const EXP4 = xid(4);
const EXP5 = xid(5);
const S1 = sid(1);
const S2 = sid(2);
const S3 = sid(3);
const S4 = sid(4);
const S5 = sid(5);
const S6 = sid(6);
const S7 = sid(7);
const S8 = sid(8);
const EXPENSE_IDS = [EXP1, EXP2, EXP3, EXP4, EXP5];
const SETTLEMENT_IDS = [S1, S2, S3, S4, S5, S6, S7, S8];

const userKey = (id: string): string => `user:${id}`;
const guestKey = (id: string): string => `guest:${id}`;

const MONEY_JSON = {
  E1_PAID:
    '{"v":1,"expenseType":"itemized","totalCents":3000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000001"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000002"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000001","displayName":"Gil"}],"shares":[1000,1000,1000],"payers":[{"participantIndex":0,"amountCents":3000}],"assignmentRoomId":null}',
  E1_SPLIT:
    '{"v":1,"expenseType":"itemized","totalCents":3000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000001"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000002"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000001","displayName":"Gil"}],"shares":[1000,1000,1000],"payers":[{"participantIndex":0,"amountCents":2000},{"participantIndex":1,"amountCents":1000}],"assignmentRoomId":null}',
  E1_CARLA_TWICE:
    '{"v":1,"expenseType":"itemized","totalCents":3000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000001"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000003"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000001","displayName":"Gil"}],"shares":[1000,1000,1000],"payers":[{"participantIndex":0,"amountCents":3000}],"assignmentRoomId":null}',
  E2_EVEN:
    '{"v":1,"expenseType":"itemized","totalCents":3000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000002"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000004"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000002","displayName":"Gus"}],"shares":[1000,1000,1000],"payers":[{"participantIndex":0,"amountCents":3000}],"assignmentRoomId":null}',
  E2_UNEVEN:
    '{"v":1,"expenseType":"itemized","totalCents":3000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000002"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000004"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000002","displayName":"Gus"}],"shares":[1500,500,1000],"payers":[{"participantIndex":0,"amountCents":3000}],"assignmentRoomId":null}',
  E3_EVE:
    '{"v":1,"expenseType":"itemized","totalCents":2000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000001"},{"kind":"user","userId":"00000000-0000-0000-0000-000000000005"}],"shares":[1000,1000],"payers":[{"participantIndex":0,"amountCents":2000}],"assignmentRoomId":null}',
  E4_GUS:
    '{"v":1,"expenseType":"itemized","totalCents":2000,"participants":[{"kind":"user","userId":"00000000-0000-0000-0000-000000000001"},{"kind":"guest","guestId":"10000000-0000-0000-0000-000000000002","displayName":"Gus"}],"shares":[1000,1000],"payers":[{"participantIndex":0,"amountCents":2000}],"assignmentRoomId":null}',
} as const;
type MoneyKey = keyof typeof MONEY_JSON;

function membership(seq: number, userId: string, change: "invited" | "accepted" | "departed"): DecryptedFact {
  return { kind: "membership", seq, groupId: GROUP_ID, userId, change, createdAt: stamp(seq) };
}

function expense(
  seq: number,
  expenseId: string,
  versionNo: number,
  authorId: string,
  key: MoneyKey,
  options: { deleted?: boolean; unsigned?: boolean } = {},
): DecryptedFact {
  const moneyJson = MONEY_JSON[key];
  const money = JSON.parse(moneyJson) as MoneyV1;
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP_ID,
    expenseId,
    versionNo,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: options.deleted ? "deleted" : "active",
    participantUserIds: money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])),
    guestIds: money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])),
    money,
    moneyJson,
    signatureValid: !options.unsigned,
    createdAt: stamp(seq),
  };
}

function settlement(
  seq: number,
  settlementId: string,
  fromKind: "user" | "guest",
  fromId: string,
  toUserId: string,
  authorId: string,
  amountCents: number,
  allowOverpay: boolean,
  unsigned = false,
): DecryptedFact {
  return {
    kind: "settlement",
    seq,
    groupId: GROUP_ID,
    settlementId,
    operationId: `50000000-0000-0000-0000-${pad(seq)}`,
    fromKind,
    fromId,
    toUserId,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay,
    money: { v: 1, amountCents, allowOverpay },
    signatureValid: !unsigned,
    createdAt: stamp(seq),
  };
}

function voidOf(seq: number, settlementId: string, authorId: string): DecryptedFact {
  return {
    kind: "settlement_void",
    seq,
    groupId: GROUP_ID,
    settlementId,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: stamp(seq),
  };
}

const FACTS: DecryptedFact[] = [
  membership(1, ALICE, "invited"),
  membership(2, ALICE, "accepted"),
  membership(3, BRUNO, "invited"),
  membership(4, BRUNO, "accepted"),
  membership(5, DANI, "invited"),
  membership(6, DANI, "accepted"),
  membership(7, CARLA, "invited"),
  expense(8, EXP1, 1, ALICE, "E1_PAID"),
  expense(9, EXP1, 2, ALICE, "E1_SPLIT", { unsigned: true }),
  expense(10, EXP1, 3, ALICE, "E1_SPLIT"),
  expense(11, EXP1, 3, ALICE, "E1_SPLIT"),
  { kind: "guest_claim", seq: 12, groupId: GROUP_ID, guestId: GIL, userId: CARLA, createdAt: stamp(12) },
  membership(13, CARLA, "accepted"),
  settlement(14, S1, "guest", GIL, ALICE, ALICE, 500, false),
  expense(15, EXP1, 4, BRUNO, "E1_PAID"),
  { kind: "guest_claim", seq: 16, groupId: GROUP_ID, guestId: GIL, userId: CARLA, createdAt: stamp(16) },
  settlement(17, S2, "guest", GIL, ALICE, ALICE, 100, false),
  expense(18, EXP2, 1, BRUNO, "E2_EVEN"),
  settlement(19, S3, "guest", GUS, BRUNO, BRUNO, 1500, false),
  settlement(20, S4, "guest", GUS, BRUNO, BRUNO, 1000, false),
  voidOf(21, S4, ALICE),
  voidOf(22, S4, BRUNO),
  voidOf(23, S4, BRUNO),
  settlement(24, S5, "user", DANI, BRUNO, DANI, 1500, true),
  membership(25, DANI, "departed"),
  expense(26, EXP2, 2, BRUNO, "E2_UNEVEN"),
  expense(27, EXP2, 3, BRUNO, "E2_EVEN"),
  voidOf(28, S5, BRUNO),
  settlement(29, S6, "user", CARLA, ALICE, CARLA, 100, false, true),
  voidOf(30, S6, ALICE),
  expense(31, EXP2, 4, BRUNO, "E2_EVEN", { deleted: true }),
  expense(32, EXP1, 5, ALICE, "E1_PAID", { deleted: true }),
  expense(33, EXP1, 6, ALICE, "E1_PAID"),
  expense(34, EXP3, 1, ALICE, "E3_EVE"),
  expense(35, EXP4, 1, ALICE, "E4_GUS"),
  settlement(36, S7, "guest", GUS, BRUNO, BRUNO, 2001, true),
  settlement(37, S8, "guest", GUS, ALICE, ALICE, 1400, false),
  { kind: "guest_claim", seq: 38, groupId: GROUP_ID, guestId: GUS, userId: ALICE, createdAt: stamp(38) },
  { kind: "guest_claim", seq: 39, groupId: GROUP_ID, guestId: GUS, userId: CARLA, createdAt: stamp(39) },
  expense(40, EXP4, 2, ALICE, "E4_GUS", { deleted: true }),
  expense(41, EXP4, 3, CARLA, "E4_GUS"),
  expense(42, EXP5, 1, ALICE, "E4_GUS"),
  expense(43, EXP1, 7, ALICE, "E1_CARLA_TWICE"),
];

function rotate(fact: DecryptedFact): DecryptedFact {
  if (fact.kind === "membership" || fact.kind === "guest_claim") return fact;
  if (fact.kind === "settlement_void") return { ...fact, authorGeneration: 2 };
  return { ...fact, authorGeneration: 2, epoch: 2 };
}

const ROTATED = FACTS.map((fact) => (fact.seq >= 26 ? rotate(fact) : fact));

type Step = [seq: number, kind: string, label: string, reason: string | null];

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing fold entry");
  return value;
}

function reasonOf(state: GroupLedgerState, fact: DecryptedFact, claim: FactValidation | null): string | null {
  switch (fact.kind) {
    case "membership":
      return null;
    case "guest_claim": {
      const verdict = must(claim);
      return verdict.ok ? null : verdict.reason;
    }
    case "expense_version": {
      const { seq, expenseId } = fact;
      const record = must(must(state.expenses.get(expenseId)).versions.find((v) => v.seq === seq));
      return record.valid ? null : must(record.reason);
    }
    case "settlement": {
      const entry = must(state.settlements.get(fact.settlementId));
      return entry.valid ? null : must(entry.reason);
    }
    case "settlement_void": {
      const verdict = must(state.voidVerdicts.get(fact.seq));
      return verdict.ok ? null : verdict.reason;
    }
  }
}

function observe(state: GroupLedgerState, fact: DecryptedFact, claim: FactValidation | null): Step {
  if (fact.kind === "membership") return [fact.seq, fact.kind, "applied", null];
  const reason = reasonOf(state, fact, claim);
  return [fact.seq, fact.kind, reason === null ? "valid" : "refused", reason];
}

function runStepwise(facts: readonly DecryptedFact[]): { steps: Step[]; state: GroupLedgerState } {
  let state = emptyGroupLedgerState(GROUP_ID);
  const steps: Step[] = [];
  for (const fact of facts) {
    const claim = fact.kind === "guest_claim" ? validateGuestClaim(state, fact) : null;
    state = applyFact(state, fact);
    steps.push(observe(state, fact, claim));
  }
  return { steps, state };
}

function projectionOf(state: GroupLedgerState, steps: readonly Step[]): string {
  const lines = [`fold-golden fold=${FOLD_VERSION}`, `lastSeq=${state.lastSeq}`];
  for (const [seq, kind, label, reason] of steps) {
    lines.push(`fact ${seq} ${kind} ${label} ${reason ?? "-"}`);
  }
  for (const userId of [...state.members.keys()].sort()) {
    lines.push(`member ${userId} ${must(state.members.get(userId))}`);
  }
  for (const id of EXPENSE_IDS) {
    const entry = must(state.expenses.get(id));
    const current = entry.current === null ? "-" : `${entry.current.versionNo}:${entry.current.lifecycle}`;
    lines.push(`expense ${id} last=${entry.lastVersionNo} current=${current} invalid=${entry.invalidLatest ? 1 : 0}`);
  }
  for (const id of SETTLEMENT_IDS) {
    const entry = must(state.settlements.get(id));
    const voidSeq = entry.voidSeq === null ? "-" : String(entry.voidSeq);
    lines.push(
      `settlement ${id} valid=${entry.valid ? 1 : 0} reason=${entry.reason ?? "-"} voided=${entry.voided ? 1 : 0} voidSeq=${voidSeq}`,
    );
  }
  for (const row of balancesOf(state)) {
    lines.push(`balance ${row.kind} ${row.participantId} ${row.netCents}`);
  }
  return `${lines.join("\n")}\n`;
}

const TIMELINE: Step[] = [
  [1, "membership", "applied", null],
  [2, "membership", "applied", null],
  [3, "membership", "applied", null],
  [4, "membership", "applied", null],
  [5, "membership", "applied", null],
  [6, "membership", "applied", null],
  [7, "membership", "applied", null],
  [8, "expense_version", "valid", null],
  [9, "expense_version", "refused", "bad_signature"],
  [10, "expense_version", "valid", null],
  [11, "expense_version", "refused", "duplicate_version"],
  [12, "guest_claim", "refused", "claim_user_not_accepted"],
  [13, "membership", "applied", null],
  [14, "settlement", "valid", null],
  [15, "expense_version", "valid", null],
  [16, "guest_claim", "valid", null],
  [17, "settlement", "refused", "settlement_guest_claimed"],
  [18, "expense_version", "valid", null],
  [19, "settlement", "refused", "settlement_overpay"],
  [20, "settlement", "valid", null],
  [21, "settlement_void", "refused", "void_author_not_party"],
  [22, "settlement_void", "valid", null],
  [23, "settlement_void", "refused", "settlement_already_voided"],
  [24, "settlement", "valid", null],
  [25, "membership", "applied", null],
  [26, "expense_version", "refused", "departed_member_net_change"],
  [27, "expense_version", "valid", null],
  [28, "settlement_void", "refused", "departed_member_net_change"],
  [29, "settlement", "refused", "bad_signature"],
  [30, "settlement_void", "refused", "settlement_unknown"],
  [31, "expense_version", "refused", "departed_member_net_change"],
  [32, "expense_version", "valid", null],
  [33, "expense_version", "valid", null],
  [34, "expense_version", "refused", "participant_not_member"],
  [35, "expense_version", "valid", null],
  [36, "settlement", "valid", null],
  [37, "settlement", "refused", "settlement_overpay"],
  [38, "guest_claim", "refused", "claim_user_already_participant"],
  [39, "guest_claim", "valid", null],
  [40, "expense_version", "valid", null],
  [41, "expense_version", "valid", null],
  [42, "expense_version", "valid", null],
  [43, "expense_version", "valid", null],
];

const EXPENSE_HEADS: Record<string, unknown> = {
  [EXP1]: {
    creatorId: ALICE,
    lastVersionNo: 7,
    invalidLatest: false,
    current: { versionNo: 7, lifecycle: "active", authorId: ALICE },
    versions: [
      [8, 1, "active", true, null],
      [9, 2, "active", false, "bad_signature"],
      [10, 3, "active", true, null],
      [11, 3, "active", false, "duplicate_version"],
      [15, 4, "active", true, null],
      [32, 5, "deleted", true, null],
      [33, 6, "active", true, null],
      [43, 7, "active", true, null],
    ],
  },
  [EXP2]: {
    creatorId: BRUNO,
    lastVersionNo: 4,
    invalidLatest: true,
    current: { versionNo: 3, lifecycle: "active", authorId: BRUNO },
    versions: [
      [18, 1, "active", true, null],
      [26, 2, "active", false, "departed_member_net_change"],
      [27, 3, "active", true, null],
      [31, 4, "deleted", false, "departed_member_net_change"],
    ],
  },
  [EXP3]: {
    creatorId: null,
    lastVersionNo: 1,
    invalidLatest: true,
    current: null,
    versions: [[34, 1, "active", false, "participant_not_member"]],
  },
  [EXP4]: {
    creatorId: ALICE,
    lastVersionNo: 3,
    invalidLatest: false,
    current: { versionNo: 3, lifecycle: "active", authorId: CARLA },
    versions: [
      [35, 1, "active", true, null],
      [40, 2, "deleted", true, null],
      [41, 3, "active", true, null],
    ],
  },
  [EXP5]: {
    creatorId: ALICE,
    lastVersionNo: 1,
    invalidLatest: false,
    current: { versionNo: 1, lifecycle: "active", authorId: ALICE },
    versions: [[42, 1, "active", true, null]],
  },
};

// [id, valid, reason, voided, voidSeq, voidedBy, amountCents]
const SETTLEMENT_HEADS: unknown[][] = [
  [S1, true, null, false, null, null, 500],
  [S2, false, "settlement_guest_claimed", false, null, null, 100],
  [S3, false, "settlement_overpay", false, null, null, 1500],
  [S4, true, null, true, 22, BRUNO, 1000],
  [S5, true, null, false, null, null, 1500],
  [S6, false, "bad_signature", false, null, null, 100],
  [S7, true, null, false, null, null, 2001],
  [S8, false, "settlement_overpay", false, null, null, 1400],
];

const VOID_VERDICTS: unknown[][] = [
  [21, "void_author_not_party"],
  [22, null],
  [23, "settlement_already_voided"],
  [28, "departed_member_net_change"],
  [30, "settlement_unknown"],
];

const NETS_18 = {
  [userKey(ALICE)]: 1500,
  [userKey(BRUNO)]: 1000,
  [userKey(DANI)]: -1000,
  [guestKey(GIL)]: -500,
  [guestKey(GUS)]: -1000,
};

const NETS_24 = {
  [userKey(ALICE)]: 1500,
  [userKey(BRUNO)]: -500,
  [userKey(DANI)]: 500,
  [guestKey(GIL)]: -500,
  [guestKey(GUS)]: -1000,
};

const NET_CHECKPOINTS: Array<[number, Record<string, number>]> = [
  [8, { [userKey(ALICE)]: 2000, [userKey(BRUNO)]: -1000, [guestKey(GIL)]: -1000 }],
  [10, { [userKey(ALICE)]: 1000, [guestKey(GIL)]: -1000 }],
  [14, { [userKey(ALICE)]: 500, [guestKey(GIL)]: -500 }],
  [15, { [userKey(ALICE)]: 1500, [userKey(BRUNO)]: -1000, [guestKey(GIL)]: -500 }],
  [18, NETS_18],
  [20, { [userKey(ALICE)]: 1500, [userKey(DANI)]: -1000, [guestKey(GIL)]: -500 }],
  [22, NETS_18],
  [24, NETS_24],
  [27, NETS_24],
  [
    32,
    {
      [userKey(ALICE)]: -500,
      [userKey(BRUNO)]: 500,
      [userKey(DANI)]: 500,
      [guestKey(GIL)]: 500,
      [guestKey(GUS)]: -1000,
    },
  ],
  [33, NETS_24],
  [35, { ...NETS_24, [userKey(ALICE)]: 2500, [guestKey(GUS)]: -2000 }],
  [36, { ...NETS_24, [userKey(ALICE)]: 2500, [userKey(BRUNO)]: -2501, [guestKey(GUS)]: 1 }],
  [40, { ...NETS_24, [userKey(BRUNO)]: -2501, [guestKey(GUS)]: 1001 }],
  [42, { ...NETS_24, [userKey(ALICE)]: 3500, [userKey(BRUNO)]: -2501, [guestKey(GUS)]: -999 }],
];

describe("fold golden log", () => {
  const run = runStepwise(FACTS);

  it("pins the per-fact verdict timeline", () => {
    expect(run.steps).toEqual(TIMELINE);
  });

  it("pins expense heads and version records", () => {
    const actual = Object.fromEntries(
      EXPENSE_IDS.map((id) => {
        const entry = must(run.state.expenses.get(id));
        const current = entry.current && {
          versionNo: entry.current.versionNo,
          lifecycle: entry.current.lifecycle,
          authorId: entry.current.authorId,
        };
        return [
          id,
          {
            creatorId: entry.creatorId,
            lastVersionNo: entry.lastVersionNo,
            invalidLatest: entry.invalidLatest,
            current,
            versions: entry.versions.map((v) => [v.seq, v.versionNo, v.lifecycle, v.valid, v.reason]),
          },
        ];
      }),
    );
    expect(actual).toEqual(EXPENSE_HEADS);
  });

  it("pins settlement heads, void provenance, and amounts", () => {
    const actual = SETTLEMENT_IDS.map((id) => {
      const entry = must(run.state.settlements.get(id));
      return [id, entry.valid, entry.reason, entry.voided, entry.voidSeq, entry.voidedBy, entry.amountCents];
    });
    expect(actual).toEqual(SETTLEMENT_HEADS);
    expect(must(run.state.settlements.get(S4)).voidedAt).toBe("2026-11-02T10:22:00Z");
    expect(must(run.state.settlements.get(S5)).allowOverpay).toBe(true);
  });

  it("pins void verdicts in application order", () => {
    const actual = [...run.state.voidVerdicts].map(([seq, verdict]) => [seq, verdict.ok ? null : verdict.reason]);
    expect(actual).toEqual(VOID_VERDICTS);
  });

  it("pins membership, departure, guest ownership, and claims", () => {
    expect(Object.fromEntries(run.state.members)).toEqual({
      [ALICE]: "accepted",
      [BRUNO]: "accepted",
      [CARLA]: "accepted",
      [DANI]: "departed",
    });
    expect([...run.state.departedUserIds]).toEqual([DANI]);
    expect(Object.fromEntries(run.state.guestOwners)).toEqual({ [GIL]: EXP1, [GUS]: EXP2 });
    expect(Object.fromEntries(run.state.guestClaims)).toEqual({ [GIL]: CARLA, [GUS]: CARLA });
  });

  it("pins raw nets at checkpoints", () => {
    const actual = NET_CHECKPOINTS.map(([seq]) => [
      seq,
      Object.fromEntries(foldGroupLedger(GROUP_ID, FACTS.slice(0, seq)).rawNets),
    ]);
    expect(actual).toEqual(NET_CHECKPOINTS);
  });

  it("pins final signed-centavo balances", () => {
    expect(balancesOf(run.state)).toEqual([
      { kind: "user", participantId: ALICE, netCents: 3500 },
      { kind: "user", participantId: BRUNO, netCents: -1501 },
      { kind: "user", participantId: CARLA, netCents: -2499 },
      { kind: "user", participantId: DANI, netCents: 500 },
    ]);
  });

  it("folds the same log in pages", () => {
    const pages = [FACTS.slice(0, 5), FACTS.slice(5, 19), FACTS.slice(19, 27), FACTS.slice(27, 35), FACTS.slice(35)];
    const paged = pages.reduce((state, page) => applyFacts(state, page), emptyGroupLedgerState(GROUP_ID));
    expect(paged).toEqual(run.state);
  });

  it("leaves verdicts and state unchanged under epoch and author-generation rotation", () => {
    const replay = runStepwise(ROTATED);
    expect(replay.steps).toEqual(run.steps);
    expect(replay.state).toEqual(run.state);
  });

  it("pins the canonical projection digest", () => {
    expect(createHash("sha256").update(projectionOf(run.state, run.steps), "utf8").digest("hex")).toBe(
      PROJECTION_SHA256,
    );
  });
});
