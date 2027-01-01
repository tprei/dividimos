import { describe, expect, it } from "vitest";

import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type GroupLedgerState } from "./fold";
import {
  validateExpenseVersion,
  validateSettlement,
  validateSettlementVoid,
  type FactInvalidReason,
} from "./fact-rules";
import { checkNewSettlement } from "./new-fact-rules";
import type {
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
} from "./facts";
import { moneyV1, membershipFact, expenseFact } from "@/test/fact-fixtures";

const GROUP_ID = "20000000-0000-0000-0000-000000000001";
const EXPENSE_ID = "30000000-0000-0000-0000-000000000001";
const SETTLEMENT_ID = "40000000-0000-0000-0000-000000000001";
const ROOM_ID = "50000000-0000-0000-0000-000000000001";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ALICE = uid(1);
const BRUNO = uid(2);
const CARLA = uid(3);
const GUEST = gid(1);

function twoUsersMoney(shares: [number, number] = [50, 50]): MoneyV1 {
  return moneyV1({
    v: 1,
    expenseType: "itemized",
    totalCents: 100,
    participants: [
      { kind: "user", userId: ALICE },
      { kind: "user", userId: BRUNO },
    ],
    shares,
    payers: [{ participantIndex: 0, amountCents: 100 }],
  });
}

function memberFacts(statuses: Record<string, "invited" | "accepted" | "departed">, startSeq = 1): DecryptedFact[] {
  let seq = startSeq;
  return Object.entries(statuses).map(([userId, change]) => {
    seq += 1;
    return membershipFact({ seq, groupId: GROUP_ID, userId, change, createdAt: "2026-11-02T10:00:00Z" });
  });
}

function stateWith(...facts: DecryptedFact[]): GroupLedgerState {
  return foldGroupLedger(GROUP_ID, facts);
}

function acceptedPair(): GroupLedgerState {
  return stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }));
}

function versionFact(input: Partial<DecryptedExpenseVersion> = {}): DecryptedExpenseVersion {
  const money = input.money === undefined ? twoUsersMoney() : input.money;
  return expenseFact({
    seq: input.seq ?? 100,
    groupId: GROUP_ID,
    expenseId: input.expenseId ?? EXPENSE_ID,
    versionNo: input.versionNo ?? 1,
    authorId: input.authorId ?? ALICE,
    authorGeneration: 1,
    schemaVersion: input.schemaVersion ?? 1,
    lifecycle: input.lifecycle ?? "active",
    participantUserIds:
      input.participantUserIds ??
      (money === null ? [] : money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : []))),
    guestIds:
      input.guestIds ?? money?.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort() ?? [],
    money,
    moneyJson: input.moneyJson !== undefined ? input.moneyJson : money === null ? null : encodeMoneyV1(money),
    signatureValid: input.signatureValid ?? true,
    createdAt: "2026-11-02T10:00:00Z",
  });
}

function settlementFact(input: Partial<DecryptedSettlement> = {}): DecryptedSettlement {
  const money = input.money === undefined ? ({ v: 1, amountCents: 100, allowOverpay: false } as const) : input.money;
  return {
    kind: "settlement",
    seq: input.seq ?? 100,
    groupId: GROUP_ID,
    settlementId: input.settlementId ?? SETTLEMENT_ID,
    operationId: input.operationId ?? SETTLEMENT_ID,
    fromKind: input.fromKind ?? "user",
    fromId: input.fromId ?? BRUNO,
    toUserId: input.toUserId ?? ALICE,
    authorId: input.authorId ?? input.fromId ?? BRUNO,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: input.schemaVersion ?? 1,
    allowOverpay: input.allowOverpay ?? money?.allowOverpay ?? false,
    money,
    signatureValid: input.signatureValid ?? true,
    createdAt: "2026-11-02T10:00:00Z",
  };
}

function voidFact(input: Partial<DecryptedSettlementVoid> = {}): DecryptedSettlementVoid {
  return {
    kind: "settlement_void",
    seq: input.seq ?? 100,
    groupId: GROUP_ID,
    settlementId: input.settlementId ?? SETTLEMENT_ID,
    authorId: input.authorId ?? ALICE,
    authorGeneration: 1,
    signatureValid: input.signatureValid ?? true,
    createdAt: "2026-11-02T10:00:00Z",
  };
}

function expectReason(reason: FactInvalidReason) {
  return { ok: false as const, reason };
}

describe("validateExpenseVersion", () => {
  it("accepts a canonical first version", () => {
    expect(validateExpenseVersion(acceptedPair(), versionFact())).toEqual({ ok: true });
  });

  it("rejects a bad signature first", () => {
    expect(validateExpenseVersion(acceptedPair(), versionFact({ signatureValid: false }))).toEqual(
      expectReason("bad_signature"),
    );
  });

  it("reports an unknown schema as unsupported and a decode failure as money_invalid", () => {
    expect(
      validateExpenseVersion(acceptedPair(), versionFact({ money: null, moneyJson: null, schemaVersion: 2 })),
    ).toEqual(expectReason("unsupported_schema"));
    expect(validateExpenseVersion(acceptedPair(), versionFact({ money: null, moneyJson: null }))).toEqual(
      expectReason("money_invalid"),
    );
  });

  it("requires the envelope participant ids to equal the sorted money user ids", () => {
    expect(validateExpenseVersion(acceptedPair(), versionFact({ participantUserIds: [ALICE] }))).toEqual(
      expectReason("participant_ids_mismatch"),
    );
    expect(validateExpenseVersion(acceptedPair(), versionFact({ participantUserIds: [BRUNO, ALICE] }))).toEqual({
      ok: true,
    });
  });

  it("rejects unsigned guest routing that disagrees with the signed money", () => {
    expect(validateExpenseVersion(acceptedPair(), versionFact({ guestIds: [uid(99)] }))).toEqual(
      expectReason("guest_ids_mismatch"),
    );
  });

  it("requires the author to be accepted and every user participant to be a member at seq", () => {
    const invited = stateWith(...memberFacts({ [ALICE]: "invited", [BRUNO]: "accepted" }));
    expect(validateExpenseVersion(invited, versionFact())).toEqual(expectReason("author_not_accepted"));

    const strangers = stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "invited" }));
    expect(
      validateExpenseVersion(
        strangers,
        versionFact({
          authorId: CARLA,
          money: twoUsersMoney(),
          participantUserIds: [ALICE, BRUNO],
        }),
      ),
    ).toEqual(expectReason("author_not_accepted"));

    expect(
      validateExpenseVersion(
        stateWith(...memberFacts({ [ALICE]: "accepted" })),
        versionFact({ money: twoUsersMoney(), participantUserIds: [ALICE, BRUNO] }),
      ),
    ).toEqual(expectReason("participant_not_member"));
  });

  it("requires the version 1 author to be a user participant", () => {
    expect(
      validateExpenseVersion(
        stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "accepted" })),
        versionFact({ authorId: CARLA }),
      ),
    ).toEqual(expectReason("author_not_participant"));
  });

  it("lets only the creator or a participant of the last valid version edit", () => {
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "accepted" }),
      versionFact({ seq: 10 }),
    );
    expect(validateExpenseVersion(state, versionFact({ seq: 11, versionNo: 2, authorId: CARLA }))).toEqual(
      expectReason("editor_not_allowed"),
    );
    expect(validateExpenseVersion(state, versionFact({ seq: 11, versionNo: 2, authorId: BRUNO }))).toEqual({
      ok: true,
    });
    expect(validateExpenseVersion(state, versionFact({ seq: 11, versionNo: 2, authorId: ALICE }))).toEqual({
      ok: true,
    });
  });

  it("pins assignment room expenses to their version 1 author, room, and itemized type", () => {
    const roomMoney: MoneyV1 = { ...twoUsersMoney(), assignmentRoomId: ROOM_ID };
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      versionFact({ seq: 10, money: roomMoney }),
    );
    expect(
      validateExpenseVersion(state, versionFact({ seq: 11, versionNo: 2, authorId: BRUNO, money: roomMoney })),
    ).toEqual(expectReason("assignment_room_editor"));
    expect(
      validateExpenseVersion(
        state,
        versionFact({
          seq: 11,
          versionNo: 2,
          authorId: ALICE,
          money: { ...roomMoney, assignmentRoomId: ROOM_ID, totalCents: 100 },
        }),
      ),
    ).toEqual({ ok: true });
    expect(
      validateExpenseVersion(
        state,
        versionFact({
          seq: 11,
          versionNo: 2,
          authorId: ALICE,
          money: { ...roomMoney, shares: [51, 49] },
          moneyJson: encodeMoneyV1({ ...roomMoney, shares: [51, 49], assignmentRoomId: ROOM_ID }),
        }),
      ),
    ).toEqual({ ok: true });
  });

  it("rejects version gaps and replays as duplicates", () => {
    expect(validateExpenseVersion(acceptedPair(), versionFact({ versionNo: 2 }))).toEqual(
      expectReason("duplicate_version"),
    );
    const state = stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }), versionFact({ seq: 10 }));
    expect(validateExpenseVersion(state, versionFact({ seq: 11 }))).toEqual(expectReason("duplicate_version"));
  });

  it("enforces the lifecycle money equality and restore rules", () => {
    const state = stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }), versionFact({ seq: 10 }));
    const changed = twoUsersMoney([30, 70]);
    expect(
      validateExpenseVersion(
        state,
        versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted", money: changed, moneyJson: encodeMoneyV1(changed) }),
      ),
    ).toEqual(expectReason("lifecycle_money_mismatch"));

    const deleted = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      versionFact({ seq: 10 }),
      versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted" }),
    );
    expect(validateExpenseVersion(deleted, versionFact({ seq: 12, versionNo: 3, lifecycle: "deleted" }))).toEqual(
      expectReason("expense_deleted"),
    );
    expect(
      validateExpenseVersion(
        deleted,
        versionFact({ seq: 12, versionNo: 3, lifecycle: "active", money: changed, moneyJson: encodeMoneyV1(changed) }),
      ),
    ).toEqual(expectReason("lifecycle_money_mismatch"));
    expect(validateExpenseVersion(deleted, versionFact({ seq: 12, versionNo: 3, lifecycle: "active" }))).toEqual({
      ok: true,
    });

    const reInvitedPair = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "invited" }),
      versionFact({ seq: 10 }),
      versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted" }),
    );
    expect(validateExpenseVersion(reInvitedPair, versionFact({ seq: 12, versionNo: 3, lifecycle: "active" }))).toEqual(
      expectReason("restore_participant_not_accepted"),
    );
  });

  it("freezes the net of departed members across their other expenses", () => {
    const base = twoUsersMoney();
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "accepted" }),
      versionFact({ seq: 10, expenseId: EXPENSE_ID }),
      versionFact({ seq: 11, expenseId: "30000000-0000-0000-0000-000000000002" }),
      membershipFact({
        seq: 12,
        groupId: GROUP_ID,
        userId: BRUNO,
        change: "departed",
        createdAt: "2026-11-02T10:00:00Z",
      }),
    );
    const replacement = base.participants.map((p) =>
      p.kind === "user" && p.userId === BRUNO ? { kind: "user" as const, userId: CARLA } : p,
    );
    const withoutBruno: MoneyV1 = { ...base, participants: replacement };
    expect(
      validateExpenseVersion(
        state,
        versionFact({ seq: 13, expenseId: "30000000-0000-0000-0000-000000000002", versionNo: 2, money: withoutBruno }),
      ),
    ).toEqual(expectReason("departed_member_net_change"));
  });

  it("allows an edit that zeroes a departed member's net", () => {
    const replacement = twoUsersMoney().participants.map((p) =>
      p.kind === "user" && p.userId === BRUNO ? { kind: "user" as const, userId: CARLA } : p,
    );
    const money: MoneyV1 = { ...twoUsersMoney(), participants: replacement };
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "accepted" }),
      versionFact({ seq: 10 }),
      membershipFact({
        seq: 11,
        groupId: GROUP_ID,
        userId: BRUNO,
        change: "departed",
        createdAt: "2026-11-02T10:00:00Z",
      }),
    );
    expect(
      validateExpenseVersion(state, versionFact({ seq: 12, versionNo: 2, money, moneyJson: encodeMoneyV1(money) })),
    ).toEqual({ ok: true });
  });
});

describe("validateSettlement", () => {
  /** Bruno has the whole share but Alice paid, so Bruno owes her 100. */
  function debtState(facts: DecryptedFact[] = []): GroupLedgerState {
    const money: MoneyV1 = moneyV1({
      v: 1,
      expenseType: "itemized",
      totalCents: 100,
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "user", userId: BRUNO },
      ],
      shares: [0, 100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    return stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      versionFact({ seq: 10, money }),
      ...facts,
    );
  }

  it("accepts a settlement authored by either party", () => {
    expect(validateSettlement(debtState(), settlementFact())).toEqual({ ok: true });
    expect(validateSettlement(debtState(), settlementFact({ authorId: BRUNO }))).toEqual({ ok: true });
  });

  it("rejects a bad signature and unknown schemas", () => {
    expect(validateSettlement(debtState(), settlementFact({ signatureValid: false }))).toEqual(
      expectReason("bad_signature"),
    );
    expect(validateSettlement(debtState(), settlementFact({ money: null, schemaVersion: 2 }))).toEqual(
      expectReason("unsupported_schema"),
    );
    expect(validateSettlement(debtState(), settlementFact({ money: null }))).toEqual(expectReason("money_invalid"));
  });

  it("rejects authors outside the user parties", () => {
    const state = stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted", [CARLA]: "accepted" }));
    expect(validateSettlement(state, settlementFact({ authorId: CARLA }))).toEqual(
      expectReason("settlement_author_not_party"),
    );
  });

  it("requires guest settlements to be signed by the creditor about a known guest", () => {
    const guestMoney: MoneyV1 = moneyV1({
      expenseType: "itemized",
      totalCents: 100,
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: GUEST, displayName: "Cunhado" },
      ],
      shares: [0, 100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      versionFact({ seq: 10, money: guestMoney, participantUserIds: [ALICE] }),
    );
    expect(
      validateSettlement(state, settlementFact({ fromKind: "guest", fromId: GUEST, authorId: ALICE, toUserId: ALICE })),
    ).toEqual({ ok: true });
    expect(
      validateSettlement(state, settlementFact({ fromKind: "guest", fromId: GUEST, authorId: GUEST, toUserId: ALICE })),
    ).toEqual(expectReason("guest_settlement_author"));
    expect(
      validateSettlement(
        state,
        settlementFact({ fromKind: "guest", fromId: gid(9), authorId: ALICE, toUserId: ALICE }),
      ),
    ).toEqual(expectReason("settlement_guest_unknown"));
  });

  it("requires both user parties to be accepted", () => {
    expect(
      validateSettlement(
        stateWith(...memberFacts({ [ALICE]: "accepted", [BRUNO]: "invited" })),
        settlementFact({ authorId: BRUNO }),
      ),
    ).toEqual(expectReason("settlement_participant_not_member"));
    expect(validateSettlement(stateWith(...memberFacts({ [ALICE]: "accepted" })), settlementFact())).toEqual(
      expectReason("settlement_participant_not_member"),
    );
  });

  it("caps non-overpay settlements at the open debt on the merged nets", () => {
    expect(
      validateSettlement(debtState(), settlementFact({ money: { v: 1, amountCents: 101, allowOverpay: false } })),
    ).toEqual(expectReason("settlement_overpay"));
    expect(
      validateSettlement(debtState(), settlementFact({ fromId: ALICE, toUserId: BRUNO, authorId: ALICE })),
    ).toEqual(expectReason("settlement_overpay"));
    expect(
      validateSettlement(debtState(), settlementFact({ money: { v: 1, amountCents: 101, allowOverpay: true } })),
    ).toEqual({ ok: true });
  });

  it.each([false, true])(
    "rejects a settlement whose mirrored override %s differs from its signed money",
    (allowOverpay) => {
      expect(
        validateSettlement(
          debtState(),
          settlementFact({
            allowOverpay,
            money: { v: 1, amountCents: 100, allowOverpay: !allowOverpay },
          }),
        ),
      ).toEqual(expectReason("overpay_mirror_mismatch"));
    },
  );

  it("counts a claimed guest's debt toward the claimer", () => {
    const guestMoney: MoneyV1 = moneyV1({
      v: 1,
      expenseType: "itemized",
      totalCents: 100,
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: GUEST, displayName: "Cunhado" },
      ],
      shares: [0, 100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [CARLA]: "accepted" }),
      versionFact({ seq: 10, money: guestMoney, participantUserIds: [ALICE] }),
      {
        kind: "guest_claim",
        seq: 11,
        groupId: GROUP_ID,
        guestId: GUEST,
        userId: CARLA,
        createdAt: "2026-11-02T10:00:00Z",
      },
    );
    expect(validateSettlement(state, settlementFact({ fromId: CARLA, toUserId: ALICE, authorId: CARLA }))).toEqual({
      ok: true,
    });
    expect(
      validateSettlement(
        state,
        settlementFact({
          fromId: CARLA,
          toUserId: ALICE,
          authorId: CARLA,
          money: { v: 1, amountCents: 101, allowOverpay: false },
        }),
      ),
    ).toEqual(expectReason("settlement_overpay"));
  });
});

describe("validateSettlement for a guest who left the expense", () => {
  const guestMoney: MoneyV1 = moneyV1({
    v: 1,
    expenseType: "itemized",
    totalCents: 100,
    participants: [
      { kind: "user", userId: ALICE },
      { kind: "guest", guestId: GUEST, displayName: "Cunhado" },
    ],
    shares: [0, 100],
    payers: [{ participantIndex: 0, amountCents: 100 }],
  });
  const members = memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" });
  const receipt = (money: { v: 1; amountCents: number; allowOverpay: boolean }) =>
    settlementFact({ fromKind: "guest", fromId: GUEST, toUserId: ALICE, authorId: ALICE, money });

  it.each<[string, DecryptedExpenseVersion]>([
    ["removed from it", versionFact({ seq: 11, versionNo: 2 })],
    ["deleted with it", versionFact({ seq: 11, versionNo: 2, lifecycle: "deleted", money: guestMoney })],
  ])("refuses a receipt from a guest %s, even with overpay", (_, departure) => {
    const state = stateWith(
      ...members,
      versionFact({ seq: 10, money: guestMoney, participantUserIds: [ALICE] }),
      departure,
    );
    expect(validateSettlement(state, receipt({ v: 1, amountCents: 100, allowOverpay: false }))).toEqual(
      expectReason("settlement_guest_former"),
    );
    expect(validateSettlement(state, receipt({ v: 1, amountCents: 101, allowOverpay: true }))).toEqual(
      expectReason("settlement_guest_former"),
    );
  });

  it("lets a new overpay pass what the receiver is owed, but never what the guest owes", () => {
    const state = stateWith(...members, versionFact({ seq: 10, money: guestMoney, participantUserIds: [ALICE] }));
    const toBruno = (amountCents: number, allowOverpay: boolean) =>
      settlementFact({
        fromKind: "guest",
        fromId: GUEST,
        toUserId: BRUNO,
        authorId: BRUNO,
        money: { v: 1, amountCents, allowOverpay },
      });
    expect(checkNewSettlement(state, toBruno(100, false))).toEqual(expectReason("settlement_overpay"));
    expect(checkNewSettlement(state, toBruno(100, true))).toEqual({ ok: true });
    expect(checkNewSettlement(state, toBruno(101, true))).toEqual(expectReason("settlement_overpay"));
    expect(validateSettlement(state, toBruno(101, true))).toEqual({ ok: true });
  });
});

describe("checkNewSettlement between members", () => {
  it("never lets a new payment pass what the payer owes, even with overpay", () => {
    const dinner = moneyV1({
      v: 1,
      expenseType: "itemized",
      totalCents: 3000,
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "user", userId: BRUNO },
      ],
      shares: [0, 3000],
      payers: [{ participantIndex: 0, amountCents: 3000 }],
    });
    const state = stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      versionFact({ seq: 10, money: dinner }),
    );
    const pays = (amountCents: number) => settlementFact({ money: { v: 1, amountCents, allowOverpay: true } });
    expect(checkNewSettlement(state, pays(3001))).toEqual(expectReason("settlement_overpay"));
    expect(checkNewSettlement(state, pays(3000))).toEqual({ ok: true });
    expect(validateSettlement(state, pays(3001))).toEqual({ ok: true });
  });
});

describe("validateSettlementVoid", () => {
  function voidableState(): GroupLedgerState {
    return stateWith(
      ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
      settlementFact({ seq: 10, money: { v: 1, amountCents: 100, allowOverpay: true } }),
    );
  }

  it("accepts a void by a user party, then rejects the double void", () => {
    expect(validateSettlementVoid(voidableState(), voidFact({ seq: 11 }))).toEqual({ ok: true });
    expect(
      validateSettlementVoid(
        stateWith(
          ...memberFacts({ [ALICE]: "accepted", [BRUNO]: "accepted" }),
          settlementFact({ seq: 10, money: { v: 1, amountCents: 100, allowOverpay: true } }),
          {
            kind: "settlement_void",
            seq: 11,
            groupId: GROUP_ID,
            settlementId: SETTLEMENT_ID,
            authorId: ALICE,
            authorGeneration: 1,
            signatureValid: true,
            createdAt: "2026-11-02T10:00:00Z",
          },
        ),
        voidFact({ seq: 12 }),
      ),
    ).toEqual(expectReason("settlement_already_voided"));
  });

  it("rejects voids by non-parties and of unknown settlements", () => {
    expect(validateSettlementVoid(voidableState(), voidFact({ seq: 11, authorId: CARLA }))).toEqual(
      expectReason("void_author_not_party"),
    );
    expect(
      validateSettlementVoid(voidableState(), voidFact({ seq: 11, settlementId: uid(9), authorId: ALICE })),
    ).toEqual(expectReason("settlement_unknown"));
  });

  it("rejects a bad signature", () => {
    expect(validateSettlementVoid(voidableState(), voidFact({ seq: 11, signatureValid: false }))).toEqual(
      expectReason("bad_signature"),
    );
  });
});

describe("applyFact seq discipline", () => {
  it("throws on duplicate or out-of-order seqs", () => {
    const fact = membershipFact({ seq: 5, groupId: GROUP_ID, userId: ALICE, createdAt: "x" });
    const next = foldGroupLedger(GROUP_ID, [fact]);
    expect(() => foldGroupLedger(GROUP_ID, [fact, fact])).toThrow(RangeError);
    expect(() => foldGroupLedger(GROUP_ID, [fact, { ...fact, seq: 4 }])).toThrow(RangeError);
    expect(next.lastSeq).toBe(5);
  });
});
