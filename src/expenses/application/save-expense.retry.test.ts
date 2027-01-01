import {
  baseState,
  CREATED_AT,
  EXPENSE,
  fakeLedger,
  GROUP,
  HEADER,
  ME,
  PAYLOAD,
  resetLedgerWriteTest,
  respondWith,
} from "@/test/ledger-write-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { rpc } from "@/shared/backend/rpc";
import { createExpense } from "@/expenses/application/save-expense";
import { loadExpense } from "@/expenses/application/load-expenses";
import { readGroup } from "@/groups/application/read-group";
import { loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn(),
}));

const REPLAYED_EXPENSE_FIELDS: readonly string[] = [
  "p_client_id",
  "p_group_id",
  "p_expense_id",
  "p_version_no",
  "p_epoch",
  "p_author_generation",
  "p_schema_version",
  "p_lifecycle",
  "p_participant_user_ids",
  "p_guest_ids",
  "p_prev_hash",
];

function expenseState(authorId: string): GroupLedgerState {
  const folded = baseState();
  folded.lastSeq = 1;
  folded.expenses.set(EXPENSE, {
    creatorId: authorId,
    createdAt: CREATED_AT,
    v1AssignmentRoomId: null,
    lastVersionNo: 1,
    versions: [{ seq: 1, versionNo: 1, valid: true, reason: null, lifecycle: "active", authorId, money: null }],
    current: null,
    invalidLatest: false,
    unsupported: false,
  });
  return folded;
}

describe("encrypted retry preflight", () => {
  beforeEach(async () => {
    await resetLedgerWriteTest();
    vi.mocked(loadExpense).mockResolvedValue(undefined);
    vi.mocked(readGroup).mockResolvedValue(undefined);
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(baseState()));
    respondWith({
      append_expense_version: () => ({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 1, eventId: null }),
    });
  });

  it("replays a same-author create retry with identical deterministic arguments", async () => {
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(expenseState(ME)));
    const first = await createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD });

    vi.mocked(loadLedger).mockResolvedValue(fakeLedger(expenseState(ME)));
    const replay = await createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD });

    const expected = { groupId: GROUP, ledgerVersion: 1, eventId: null, expenseId: EXPENSE, versionNo: 1 };
    expect(first).toEqual(expected);
    expect(replay).toEqual(expected);

    const appendCalls = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "append_expense_version");
    expect(appendCalls).toHaveLength(2);
    const [firstArgs, replayArgs] = appendCalls.map((call) => call[1] as Record<string, unknown>);
    expect(firstArgs.p_client_id).toBe(EXPENSE);
    expect(REPLAYED_EXPENSE_FIELDS.map((field) => replayArgs[field])).toEqual(
      REPLAYED_EXPENSE_FIELDS.map((field) => firstArgs[field]),
    );
  });
});
