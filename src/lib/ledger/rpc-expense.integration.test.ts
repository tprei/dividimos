import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestUsers,
  createGroupWithMembers,
  createExpense,
  equalSplitPayload,
  getBalances,
  resetRateLimit,
  decodeRpcData,
  type CreateExpenseInput,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import { decodeMutationAck } from "@/lib/ledger/decode";
import type { MutationAck } from "@/types/ledger";

assertLedgerInvariantsAfterEach();

let alice: TestUser;
let bruno: TestUser;
// Shared fixture for the pure-validation tests: every payload-rule error is
// raised before any row is written, so the group is never mutated by them.

function expenseAck(
  fn: string,
  data: unknown,
): MutationAck & { expenseId: string; versionNo: number } {
  const ack = decodeRpcData(fn, data, decodeMutationAck);
  if (typeof ack.expenseId !== "string" || typeof ack.versionNo !== "number") {
    throw new Error(`${fn} ack is missing expenseId or versionNo`);
  }
  return { ...ack, expenseId: ack.expenseId, versionNo: ack.versionNo };
}

async function createExpenseAck(
  actor: TestUser,
  input: CreateExpenseInput,
): Promise<MutationAck & { expenseId: string; versionNo: number }> {
  return expenseAck("create_expense", await createExpense(actor, input));
}

beforeEach(async () => {
  if (alice?.id) {
    await resetRateLimit("group_creates", alice.id);
  }
});

describe.skipIf(!isIntegrationTestReady)("ledger expense RPCs", () => {
  beforeAll(async () => {
    [alice, bruno] = await createTestUsers(4);
  });

  it("create returns the exact mutation ack and equal-split balances around the payer", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const ack = await createExpenseAck(alice, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });

    expect(Object.keys(ack).sort()).toEqual([
      "eventId",
      "expenseId",
      "groupId",
      "ledgerVersion",
      "versionNo",
    ]);
    expect(ack.versionNo).toBe(1);
    expect(ack.eventId).not.toBeNull();

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(1500);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-1500);
    expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
  });
});
