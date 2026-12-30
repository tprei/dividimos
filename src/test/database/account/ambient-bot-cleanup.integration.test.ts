import { describe, expect, it } from "vitest";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense, payment } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";

async function fixture({ human = false, departed = false } = {}) {
  if (!adminClient) throw new Error("retirement requires a local service client");
  const [creator, member] = await createTestUsers(2);
  const markBots = await adminClient
    .from("users")
    .update({ is_bot: true })
    .in("id", human ? [creator.id] : [creator.id, member.id]);
  expect(markBots.error).toBeNull();
  const groupId = await createKeyedGroup({ owner: creator, accepted: [member], name: "Jornada dos bots teste" });
  const [owner, peer] = await Promise.all([createE2eeActor(creator), createE2eeActor(member)]);
  if (departed) expect((await peer.client.rpc("leave_group", { p_group_id: groupId })).error).toBeNull();
  async function close() {
    expect((await owner.client.rpc("archive_group", { p_group_id: groupId })).error).toBeNull();
    const row = await adminClient?.from("groups").select("ledger_version").eq("id", groupId).single();
    if (typeof row?.data?.ledger_version !== "number") throw new Error("retirement fixture group is missing");
    return { p_group_id: groupId, p_expected_ledger_version: row.data.ledger_version };
  }
  return { admin: adminClient, groupId, owner, peer, close };
}

describe.skipIf(!isIntegrationTestReady)("retire closed bot groups", () => {
  it("retires an entire closed bot-only history, never individual facts", async () => {
    const { admin, groupId, owner, peer, close } = await fixture();
    const charge = lunchExpense(groupId, [owner.userId, peer.userId]);
    await owner.createExpense(charge);
    await peer.recordSettlement(
      payment({
        groupId,
        fromId: peer.userId,
        toUserId: owner.userId,
        amountCents: charge.payload.shares[1],
      }),
    );
    await expectActorsAgree([owner, peer], groupId, { balances: [], pairwiseEdges: [] });
    const args = await close();
    expect(await admin.rpc("retire_closed_bot_group", args)).toMatchObject({ data: true, error: null });
    const { rows } = await withPg((db) =>
      db.query(
        `SELECT id FROM public.groups WHERE id = $1
       UNION ALL SELECT group_id FROM public.ledger_membership_facts WHERE group_id = $1
       UNION ALL SELECT group_id FROM public.ledger_expense_versions WHERE group_id = $1
       UNION ALL SELECT group_id FROM public.ledger_settlements WHERE group_id = $1`,
        [groupId],
      ),
    );
    expect(rows).toEqual([]);
  });

  it.each([false, true])("refuses a group with a human member (departed: %s)", async (departed) => {
    const { admin, close } = await fixture({ human: true, departed });
    expect(await admin.rpc("retire_closed_bot_group", await close())).toMatchObject({ data: false, error: null });
  });

  it("rejects a stale revision and denies authenticated callers", async () => {
    const { admin, owner, close } = await fixture();
    const args = await close();
    expect(
      await admin.rpc("retire_closed_bot_group", {
        ...args,
        p_expected_ledger_version: args.p_expected_ledger_version - 1,
      }),
    ).toMatchObject({ data: false, error: null });
    expect(await expectRpcError(owner.client.rpc("retire_closed_bot_group", args))).toMatch(/permission denied/i);
    expect(await admin.rpc("retire_closed_bot_group", args)).toMatchObject({ data: true, error: null });
  });
});
