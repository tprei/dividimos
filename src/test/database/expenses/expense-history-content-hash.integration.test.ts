import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeExpenseHistory } from "@/ledger/infrastructure/ledger-wire";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, equalSplitPayload, rpcDecoded } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("get_expense_history contentHash", () => {
  it("returns, for each version, the SHA-256 of that version's own contentCt", async () => {
    const [alice, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const owner = await createE2eeActor(alice);
    const expense = lunchExpense(groupId, [alice.id, bruno.id]);
    await owner.createExpense(expense);
    await owner.editExpense({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: { ...expense.header, totalCents: 3000 },
      payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });

    const rows = await rpcDecoded(
      owner.client,
      "get_expense_history",
      { p_expense_id: expense.expenseId },
      decodeExpenseHistory,
    );

    expect(rows.map((row) => row.versionNo)).toEqual([1, 2]);
    for (const row of rows) {
      expect(Buffer.from(row.contentHash).toString("hex")).toBe(
        createHash("sha256").update(row.contentCt).digest("hex"),
      );
    }
  });
});
