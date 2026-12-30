import { afterEach, describe, expect, it } from "vitest";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf } from "../domain/group-balances";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  MoneyV1,
} from "@/ledger/domain/facts";
import { optimisticContents, optimisticLedgerState, stageLedgerFact } from "./pending-facts";
import { startNewSession } from "@/shared/backend/session";

const AT = "2026-11-26T10:00:00.000Z";
const GROUP = "20000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000001";
const BRUNO = "00000000-0000-4000-8000-000000000002";
const EXPENSE = "30000000-0000-4000-8000-000000000001";

function money(totalCents: number): MoneyV1 {
  const half = totalCents / 2;
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: [
      { kind: "user", userId: ANA },
      { kind: "user", userId: BRUNO },
    ],
    shares: [half, half],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    assignmentRoomId: null,
  };
}

function version(input: { versionNo: number; totalCents: number; authorId?: string }): DecryptedExpenseVersion {
  const value = money(input.totalCents);
  return {
    kind: "expense_version",
    seq: 0,
    groupId: GROUP,
    expenseId: EXPENSE,
    versionNo: input.versionNo,
    authorId: input.authorId ?? ANA,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ANA, BRUNO],
    guestIds: [],
    money: value,
    moneyJson: encodeMoneyV1(value),
    signatureValid: true,
    createdAt: AT,
  };
}

function payment(amountCents: number): DecryptedSettlement {
  const settlementId = crypto.randomUUID();
  return {
    kind: "settlement",
    seq: 0,
    groupId: GROUP,
    settlementId,
    operationId: settlementId,
    fromKind: "user",
    fromId: BRUNO,
    toUserId: ANA,
    authorId: BRUNO,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  };
}

function content(title: string): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: null,
    occurredOn: "2026-11-26",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: "equal",
  };
}

function confirmed(facts: DecryptedFact[] = []): GroupLedgerState {
  const members: DecryptedFact[] = [ANA, BRUNO].map((userId, index) => ({
    kind: "membership",
    seq: index + 1,
    groupId: GROUP,
    userId,
    change: "accepted",
    createdAt: AT,
  }));
  return foldGroupLedger(GROUP, [...members, ...facts.map((fact, index) => ({ ...fact, seq: index + 3 }))]);
}

const staged: Array<() => void> = [];

function stage(fact: DecryptedFact, body?: ContentV1): () => void {
  const unstage = stageLedgerFact(GROUP, fact, body);
  staged.push(unstage);
  return unstage;
}

afterEach(() => {
  for (const unstage of staged.splice(0)) unstage();
});

describe("optimisticLedgerState", () => {
  it("folds staged facts in issue order past the confirmed seq until each is removed", () => {
    const base = confirmed([version({ versionNo: 1, totalCents: 1000 })]);
    const removeEdit = stage(version({ versionNo: 2, totalCents: 3000 }));
    stage(payment(500));

    const shown = optimisticLedgerState(base);
    expect(shown.lastSeq).toBe(base.lastSeq + 2);
    expect(shown.expenses.get(EXPENSE)?.current?.money.totalCents).toBe(3000);
    expect(balancesOf(shown)).toEqual([
      { kind: "user", participantId: ANA, netCents: 1000 },
      { kind: "user", participantId: BRUNO, netCents: -1000 },
    ]);
    expect(base.expenses.get(EXPENSE)?.current?.versionNo).toBe(1);

    removeEdit();
    const rest = optimisticLedgerState(base);
    expect(rest.lastSeq).toBe(base.lastSeq + 1);
    expect(rest.expenses.get(EXPENSE)?.current?.versionNo).toBe(1);
    expect(balancesOf(rest)).toEqual([]);
  });

  it("leaves out a staged version once its slot is taken, by its own append or by a rival", () => {
    stage(version({ versionNo: 1, totalCents: 1000 }), content("Almoço"));
    const rival = confirmed([version({ versionNo: 1, totalCents: 4000, authorId: BRUNO })]);

    expect(optimisticLedgerState(rival)).toBe(rival);
    expect(optimisticContents(rival).size).toBe(0);
    expect(optimisticContents(confirmed()).get(EXPENSE)?.get(1)?.title).toBe("Almoço");
  });

  it("drops a second staged version for the same slot instead of marking the expense invalid", () => {
    const base = confirmed([version({ versionNo: 1, totalCents: 1000 })]);
    stage(version({ versionNo: 2, totalCents: 2000 }));
    stage(version({ versionNo: 2, totalCents: 6000 }));

    const shown = optimisticLedgerState(base).expenses.get(EXPENSE);
    expect(shown?.current?.money.totalCents).toBe(2000);
    expect(shown?.invalidLatest).toBe(false);
  });

  it("never shows another account's pending facts", () => {
    const base = confirmed([version({ versionNo: 1, totalCents: 1000 })]);
    stage(version({ versionNo: 2, totalCents: 2000 }));
    startNewSession();

    expect(optimisticLedgerState(base)).toBe(base);
  });
});
