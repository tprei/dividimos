import { describe, expect, it } from "vitest";
import { createE2eeActor, createTestUsers, equalSplitPayload } from "@/test/integration-helpers";
import {
  createKeyedGroup,
  expenseFact,
  lunchExpense,
  payment,
  paymentFact,
  splitExpense,
} from "@/test/e2ee-actor-fixtures";
import { assertEncryptedLedgerInvariants } from "@/test/ledger-invariants";
import { isIntegrationTestReady } from "@/test/integration-setup";

async function twoUserLedger() {
  const [alice, bruno] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
  const [owner, peer] = await Promise.all([alice, bruno].map(createE2eeActor));
  const expense = lunchExpense(groupId, [alice.id, bruno.id]);
  await owner.createExpense(expense);
  return { alice, bruno, groupId, owner, peer, expense };
}

async function settledLedger() {
  const ledger = await twoUserLedger();
  const settlement = payment({
    groupId: ledger.groupId,
    fromId: ledger.bruno.id,
    toUserId: ledger.alice.id,
    amountCents: 800,
  });
  await ledger.peer.recordSettlement(settlement);
  return { ...ledger, settlement };
}

describe.skipIf(!isIntegrationTestReady)("ledger invariant checker self-test", () => {
  it("accepts the reference model after a create", async () => {
    const { groupId, owner, peer, expense } = await twoUserLedger();
    await assertEncryptedLedgerInvariants([owner, peer], groupId, [expenseFact(expense)]);
  });

  it("accepts the reference model after an edit folds to version 2", async () => {
    const { alice, bruno, groupId, owner, peer, expense } = await twoUserLedger();
    const payload = equalSplitPayload([alice.id, bruno.id], 3000);
    await owner.editExpense({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: { ...expense.header, totalCents: 3000 },
      payload,
    });
    await assertEncryptedLedgerInvariants([owner, peer], groupId, [
      expenseFact({ ...expense, payload }, { versionNo: 2, status: "active" }),
    ]);
  });

  it("accepts the reference model after a settlement", async () => {
    const { groupId, owner, peer, expense, settlement } = await settledLedger();
    await assertEncryptedLedgerInvariants([owner, peer], groupId, [
      expenseFact(expense),
      paymentFact(settlement),
    ]);
  });

  it("accepts the reference model for three members with two nonzero pair debts", async () => {
    const [alice, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const [owner, peer, third] = await Promise.all([alice, bruno, carla].map(createE2eeActor));
    const aliceBruno = splitExpense(groupId, [alice.id, bruno.id], [500, 500]);
    const brunoCarla = splitExpense(groupId, [bruno.id, carla.id], [500, 500]);
    await owner.createExpense(aliceBruno);
    await peer.createExpense(brunoCarla);
    await assertEncryptedLedgerInvariants([owner, peer, third], groupId, [
      expenseFact(aliceBruno),
      expenseFact(brunoCarla),
    ]);
  });

  it("rejects a model whose expense amount differs from the ledger", async () => {
    const { alice, bruno, groupId, owner, peer, expense } = await twoUserLedger();
    const inflated = expenseFact({ ...expense, payload: equalSplitPayload([alice.id, bruno.id], 3000) });
    await expect(
      assertEncryptedLedgerInvariants([owner, peer], groupId, [inflated]),
    ).rejects.toThrow(/balances expected/);
  });

  it("rejects a model whose payer differs from the ledger", async () => {
    const { alice, bruno, groupId, owner, peer, expense } = await twoUserLedger();
    const misPaid = expenseFact({ ...expense, payload: equalSplitPayload([alice.id, bruno.id], 1600, 1) });
    await expect(
      assertEncryptedLedgerInvariants([owner, peer], groupId, [misPaid]),
    ).rejects.toThrow(/balances expected/);
  });

  it("rejects a model that omits an expense the ledger holds", async () => {
    const { groupId, owner, peer } = await twoUserLedger();
    await expect(assertEncryptedLedgerInvariants([owner, peer], groupId, [])).rejects.toThrow(/balances expected/);
  });

  it("rejects a model that marks an active expense as deleted", async () => {
    const { groupId, owner, peer, expense } = await twoUserLedger();
    const deleted = expenseFact(expense, { versionNo: 1, status: "deleted" });
    await expect(
      assertEncryptedLedgerInvariants([owner, peer], groupId, [deleted]),
    ).rejects.toThrow(/balances expected/);
  });

  it("rejects a model that omits a confirmed settlement", async () => {
    const { groupId, owner, peer, expense } = await settledLedger();
    await expect(
      assertEncryptedLedgerInvariants([owner, peer], groupId, [expenseFact(expense)]),
    ).rejects.toThrow(/balances expected/);
  });

  it("rejects a model that marks a confirmed settlement as voided", async () => {
    const { groupId, owner, peer, expense, settlement } = await settledLedger();
    const voided = { ...paymentFact(settlement), status: "voided" as const };
    await expect(
      assertEncryptedLedgerInvariants([owner, peer], groupId, [expenseFact(expense), voided]),
    ).rejects.toThrow(/balances expected/);
  });

  it("rejects a model whose pair debts differ while every balance matches", async () => {
    const [alice, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const [owner, peer, third] = await Promise.all([alice, bruno, carla].map(createE2eeActor));
    const aliceBruno = splitExpense(groupId, [alice.id, bruno.id], [500, 500]);
    const brunoCarla = splitExpense(groupId, [bruno.id, carla.id], [500, 500]);
    await owner.createExpense(aliceBruno);
    await peer.createExpense(brunoCarla);
    const aliceCarla = splitExpense(groupId, [alice.id, carla.id], [500, 500]);
    await expect(
      assertEncryptedLedgerInvariants([owner, peer, third], groupId, [expenseFact(aliceCarla)]),
    ).rejects.toThrow(/pairwise edges expected/);
  });
});
