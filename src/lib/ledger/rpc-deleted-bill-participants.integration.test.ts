import { describe, expect, it } from "vitest";
import { decodeLedgerExpenseContext } from "@/lib/sync/ledger-wire";
import type { AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import type { ActorProjection } from "@/test/e2ee-actor-projection";
import {
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  rpcDecoded,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import type { ExpenseHeader, ExpensePayload } from "@/types/ledger";

assertLedgerInvariantsAfterEach();

function expenseHeader(title: string, totalCents: number): ExpenseHeader {
  return {
    occurredOn: "2026-11-26",
    title,
    merchantName: null,
    expenseType: "single_amount",
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
  };
}

function newExpense(
  groupId: string,
  expenseId: string,
  header: ExpenseHeader,
  payload: ExpensePayload,
): AppendNewExpenseInput {
  return { groupId, expenseId, clientId: crypto.randomUUID(), assignmentRoomId: null, receiptAccessKey: null, header, payload };
}

function expenseRow(projection: ActorProjection, expenseId: string) {
  const row = projection.expenses.find((expense) => expense.expenseId === expenseId);
  if (row === undefined) throw new Error(`expense ${expenseId} is missing from the projection`);
  return row;
}

describe.skipIf(!isIntegrationTestReady)("participants of deleted bills", () => {
  it("keeps every participant with pre-delete shares visible after delete and restores unchanged", async () => {
    const [alice, bob] = await createTestUsers(2);
    const [aliceActor, bobActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(bob)]);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const expenseId = crypto.randomUUID();
    const guestId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(groupId, expenseId, expenseHeader("Churrasco", 9000), {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId, displayName: "Convidado 1" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
      itemAssignments: null,
    }));
    const signedMoney = {
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId, displayName: "Convidado 1" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
    };

    const before = await expectActorsAgree([aliceActor, bobActor], groupId);
    const { shares } = expenseRow(before, expenseId);
    expect(shares).toHaveLength(3);
    expect(shares).toEqual(expect.arrayContaining([
      { kind: "user", id: alice.id, shareCents: 3000, paidCents: 9000 },
      { kind: "user", id: bob.id, shareCents: 3000, paidCents: 0 },
      { kind: "guest", id: guestId, shareCents: 3000, paidCents: 0 },
    ]));
    expect(expenseRow(before, expenseId).lifecycle).toBe("active");
    expect((await aliceActor.history(expenseId)).versions[0].money).toMatchObject(signedMoney);

    await aliceActor.deleteExpense({ expenseId, groupId });
    const deleted = await expectActorsAgree([aliceActor, bobActor], groupId);
    expect(expenseRow(deleted, expenseId)).toMatchObject({ lifecycle: "deleted", shares });
    const bobHistory = await bobActor.history(expenseId);
    expect(bobHistory.versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "deleted"]);
    expect(bobHistory.versions.map(({ money }) => money)).toEqual([
      expect.objectContaining(signedMoney),
      expect.objectContaining(signedMoney),
    ]);
    expect(bobHistory.versions[1].moneyJson).toBe(bobHistory.versions[0].moneyJson);
    expect((await bobActor.sync(groupId)).guestClaims.get(guestId)).toBeUndefined();
    const context = await rpcDecoded(bobActor.client, "get_ledger_expense_context", {
      p_expense_id: expenseId,
    }, decodeLedgerExpenseContext);
    expect(context).toEqual({ groupId, assignmentRoom: null, claimLinks: [] });

    await aliceActor.restoreExpense({ expenseId, groupId });
    const restored = await expectActorsAgree([aliceActor, bobActor], groupId);
    expect(expenseRow(restored, expenseId)).toMatchObject({ lifecycle: "active", shares });
    const restoredHistory = await bobActor.history(expenseId);
    expect(restoredHistory.versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "deleted", "active"]);
    expect(restoredHistory.versions[2].moneyJson).toBe(bobHistory.versions[0].moneyJson);
  });

  it("returns participant balances to zero while the bill stays deleted", async () => {
    const [alice, bob] = await createTestUsers(2);
    const [aliceActor, bobActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(bob)]);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const expenseId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(
      groupId,
      expenseId,
      expenseHeader("Mercado", 8000),
      equalSplitPayload([alice.id, bob.id], 8000),
    ));
    const before = await expectActorsAgree([aliceActor, bobActor], groupId);
    expect(before.balances).toHaveLength(2);
    expect(before.balances).toContainEqual({ kind: "user", participantId: alice.id, netCents: 4000 });
    expect(before.balances).toContainEqual({ kind: "user", participantId: bob.id, netCents: -4000 });

    await aliceActor.deleteExpense({ expenseId, groupId });
    const deleted = await expectActorsAgree([aliceActor, bobActor], groupId);
    expect(deleted.balances).toEqual([]);
    expect(expenseRow(deleted, expenseId).lifecycle).toBe("deleted");

    await aliceActor.restoreExpense({ expenseId, groupId });
  });

  it("denies a non-member read of a deleted bill with not_a_member", async () => {
    const [alice, bob, outsider] = await createTestUsers(3);
    const [aliceActor, outsiderActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(outsider)]);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const expenseId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(
      groupId,
      expenseId,
      expenseHeader("Padaria", 3000),
      equalSplitPayload([alice.id, bob.id], 3000),
    ));
    await aliceActor.deleteExpense({ expenseId, groupId });

    await expect(outsiderActor.history(expenseId)).rejects.toMatchObject({ code: "not_a_member" });
    expect(await expectRpcError(outsiderActor.client.rpc("get_ledger_expense_context", { p_expense_id: expenseId })))
      .toBe("not_a_member");
  });

  it("denies the live context read for a deleted bill to a non-member", async () => {
    const [alice, bob, outsider] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(alice, [bob], "Leitura negada");
    const { expenseId } = await createExpense(alice, {
      groupId, title: "Padaria", totalCents: 3000, payload: equalSplitPayload([alice.id, bob.id], 3000),
    });
    expect((await authenticateAs(alice).rpc("delete_expense", { p_expense_id: expenseId })).error).toBeNull();
    expect(await expectRpcError(authenticateAs(outsider).rpc("get_expense_context", { p_expense_id: expenseId })))
      .toBe("not_a_member");
  });
});
