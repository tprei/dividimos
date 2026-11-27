import { afterEach, describe, expect, it } from "vitest";
import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { decodeExpenseAppendAck } from "@/lib/sync/ledger-append-args";
import { createKeyedGroup, expenseFact, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

import {
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady, untrackTestGroup } from "@/test/integration-setup";
import { assertEncryptedLedgerInvariants, assertLedgerInvariants } from "@/test/ledger-invariants";

/**
 * Every other ledger suite trusts assertLedgerInvariants to notice corruption.
 * These cases corrupt a group on purpose so a harness that silently stopped
 * checking cannot pass.
 */
describe.skipIf(!isIntegrationTestReady)("assertLedgerInvariants", () => {
  async function corruptibleGroup(): Promise<{ groupId: string; expenseId: string; payerId: string }> {
    const [alice, bruno] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const expense = await createExpense(alice, {
      groupId,
      totalCents: 4000,
      payload: equalSplitPayload([alice.id, bruno.id], 4000),
    });
    untrackTestGroup(groupId);
    return { groupId, expenseId: expense.expenseId, payerId: alice.id };
  }

  it("passes on a group built through the RPCs", async () => {
    const { groupId } = await corruptibleGroup();
    await expect(assertLedgerInvariants(groupId)).resolves.toBeUndefined();
  });

  it("catches a projection that no longer sums to zero", async () => {
    const { groupId, payerId } = await corruptibleGroup();
    await withPg((client) =>
      client.query(
        "update public.group_balances set net_cents = net_cents + 1 " +
          "where group_id = $1 and participant_id = $2",
        [groupId, payerId],
      ),
    );

    await expect(assertLedgerInvariants(groupId)).rejects.toThrow(/\[1\][\s\S]*\[3\]/);
  });

  it("catches a raw version payload edit the projection never saw", async () => {
    const { groupId, expenseId } = await corruptibleGroup();
    await withPg(async (client) => {
      const { rows } = await client.query<{ payload: { shares: number[] } }>(
        "select payload from public.expense_versions ev " +
          "join public.expenses e on e.id = ev.expense_id " +
          "where e.id = $1 and ev.version_no = e.current_version_no",
        [expenseId],
      );
      const payload = rows[0].payload;
      payload.shares = [payload.shares[0] + 1, payload.shares[1] - 1];
      await client.query(
        "update public.expense_versions set payload = $2 " +
          "where expense_id = $1 and version_no = " +
          "(select current_version_no from public.expenses where id = $1)",
        [expenseId, JSON.stringify(payload)],
      );
    });

    await expect(assertLedgerInvariants(groupId)).rejects.toThrow(/\[3\]/);
  });

  it("rejects a zeroed row in the projection via group_balances_nonzero constraint", async () => {
    const { groupId } = await corruptibleGroup();
    await expect(
      withPg((client) =>
        client.query(
          "insert into public.group_balances (group_id, kind, participant_id, net_cents) " +
            "values ($1, 'guest', gen_random_uuid(), 0)",
          [groupId],
        ),
      ),
    ).rejects.toThrow(/group_balances_nonzero/);
  });
});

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
    invariantChecks.push(() => assertEncryptedLedgerInvariants([owner, peer], groupId, [expenseFact(expense)]));
    const prepared = await owner.prepareEdit({
      groupId, expenseId: expense.expenseId, expectedVersionNo: 1,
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
    const ack = actorRpcValue(await owner.client.rpc("append_expense_version", {
      ...prepared.args, p_signature: toPgBytea(signature),
    }), decodeExpenseAppendAck);
    expect(ack.versionNo).toBe(2);
    const state = await peer.sync(groupId);
    expect(state.expenses.get(expense.expenseId)?.versions[1]).toMatchObject({
      seq: ack.ledgerVersion, valid: false, reason: "bad_signature",
    });
  });

  it("ignores an accepted routing change that disagrees with the signed guest allocation", async () => {
    const { groupId, owner, peer, expense, prepared } = await keyedFixture();
    const guestId = crypto.randomUUID();
    const ack = actorRpcValue(await owner.client.rpc("append_expense_version", {
      ...prepared.args, p_guest_ids: [guestId],
    }), decodeExpenseAppendAck);
    const state = await peer.sync(groupId);
    expect(state.expenses.get(expense.expenseId)?.versions[1]).toMatchObject({
      seq: ack.ledgerVersion, valid: false, reason: "guest_ids_mismatch",
    });
    expect(state.guestOwners.has(guestId)).toBe(false);
  });

  it("rejects a malformed tuple and an outsider without appending a fact", async () => {
    const { groupId, owner, prepared } = await keyedFixture();
    const { lastSeq } = await owner.sync(groupId);
    const [outsider] = await createTestUsers(1);
    const denied = await authenticateAs(outsider).rpc("append_expense_version", prepared.args);
    expect(denied.error?.message).toBe("not_a_member");
    const malformed = await owner.client.rpc("append_expense_version", {
      ...prepared.args, p_signature: toPgBytea(Uint8Array.of(0)),
    });
    expect(malformed.error?.message).toBe("invalid_argument");
    expect((await owner.sync(groupId)).lastSeq).toBe(lastSeq);
  });
});
