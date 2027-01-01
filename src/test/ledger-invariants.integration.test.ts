import { afterEach, describe, expect, it } from "vitest";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { decodeExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { createKeyedGroup, expenseFact, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

import { authenticateAs, createE2eeActor, createTestUsers, equalSplitPayload } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariants } from "@/test/ledger-invariants";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger invariants", () => {
  const invariantChecks: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const check of invariantChecks.splice(0)) await check();
  });

  async function keyedFixture() {
    const [alice, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(alice), createE2eeActor(bruno)]);
    const expense = lunchExpense(groupId, [alice.id, bruno.id]);
    await owner.createExpense(expense);
    invariantChecks.push(() => assertLedgerInvariants([owner, peer], groupId, [expenseFact(expense)]));
    const prepared = await owner.prepareEdit({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: { ...expense.header, totalCents: 3000 },
      payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });
    return { groupId, owner, peer, expense, prepared };
  }

  it("agrees on a conserved projection after a valid encrypted write", async () => {
    const fixture = await keyedFixture();
    expect(fixture.owner.projection(fixture.groupId).balances).toHaveLength(2);
  });

  it("keeps the last valid money when an accepted envelope has a changed signature byte", async () => {
    const { groupId, owner, peer, expense, prepared } = await keyedFixture();
    const signature = fromPgBytea(prepared.args.p_signature);
    signature[0] ^= 1;
    const ack = actorRpcValue(
      await owner.client.rpc("append_expense_version", {
        ...prepared.args,
        p_signature: toPgBytea(signature),
      }),
      decodeExpenseAppendAck,
    );
    expect(ack.versionNo).toBe(2);
    const state = await peer.sync(groupId);
    expect(state.expenses.get(expense.expenseId)?.versions[1]).toMatchObject({
      seq: ack.ledgerVersion,
      valid: false,
      reason: "bad_signature",
    });
  });

  it("ignores an accepted routing change that disagrees with the signed guest allocation", async () => {
    const { groupId, owner, peer, expense, prepared } = await keyedFixture();
    const guestId = crypto.randomUUID();
    const ack = actorRpcValue(
      await owner.client.rpc("append_expense_version", {
        ...prepared.args,
        p_guest_ids: [guestId],
      }),
      decodeExpenseAppendAck,
    );
    const state = await peer.sync(groupId);
    expect(state.expenses.get(expense.expenseId)?.versions[1]).toMatchObject({
      seq: ack.ledgerVersion,
      valid: false,
      reason: "guest_ids_mismatch",
    });
    expect(state.guestLabels.has(guestId)).toBe(false);
  });

  it("rejects a malformed tuple and an outsider without appending a fact", async () => {
    const { groupId, owner, prepared } = await keyedFixture();
    const { lastSeq } = await owner.sync(groupId);
    const [outsider] = await createTestUsers(1);
    const denied = await authenticateAs(outsider).rpc("append_expense_version", prepared.args);
    expect(denied.error?.message).toBe("not_a_member");
    const malformed = await owner.client.rpc("append_expense_version", {
      ...prepared.args,
      p_signature: toPgBytea(Uint8Array.of(0)),
    });
    expect(malformed.error?.message).toBe("invalid_argument");
    expect((await owner.sync(groupId)).lastSeq).toBe(lastSeq);
  });
});
