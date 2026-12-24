import { describe, expect, it } from "vitest";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, equalSplitPayload, expectRpcError } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("append_expense_version refuses non-members at the append", () => {
  it("refuses a raw create from a non-member and leaves the ledger unchanged", async () => {
    const [alice, bruno, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const owner = await createE2eeActor(alice);
    const outsider = await createE2eeActor(dave);
    const expense = lunchExpense(groupId, [alice.id, bruno.id]);
    const { args } = await owner.prepareExpense(expense);
    const before = await owner.sync(groupId);

    expect(await expectRpcError(outsider.client.rpc("append_expense_version", args))).toBe("not_a_member");

    const after = await owner.sync(groupId);
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(after.expenses.has(expense.expenseId)).toBe(false);
  });

  it("refuses a raw edit from a non-member and leaves the expense at version 1", async () => {
    const [alice, bruno, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const owner = await createE2eeActor(alice);
    const outsider = await createE2eeActor(dave);
    const expense = lunchExpense(groupId, [alice.id, bruno.id]);
    await owner.createExpense(expense);
    const { args } = await owner.prepareEdit({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: { ...expense.header, totalCents: 3000 },
      payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });
    const before = await owner.sync(groupId);

    expect(await expectRpcError(outsider.client.rpc("append_expense_version", args))).toBe("not_a_member");

    const after = await owner.sync(groupId);
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(after.expenses.get(expense.expenseId)?.lastVersionNo).toBe(1);
  });

  it("refuses a raw create from an invited member who has not accepted", async () => {
    const [alice, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno], invited: [carla] });
    const owner = await createE2eeActor(alice);
    const invitee = await createE2eeActor(carla);
    const expense = lunchExpense(groupId, [alice.id, bruno.id]);
    const { args } = await owner.prepareExpense(expense);
    const before = await owner.sync(groupId);

    expect(await expectRpcError(invitee.client.rpc("append_expense_version", args))).toBe("not_a_member");

    const after = await owner.sync(groupId);
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(after.expenses.has(expense.expenseId)).toBe(false);
  });
});
