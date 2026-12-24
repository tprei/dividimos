import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/shared/backend/database";
import { serviceClient } from "@/test/rpc-key-directory-test-support";
import { createKeyedGroup, lunchExpense, payment } from "@/test/e2ee-actor-fixtures";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

type DirectoryKey = { userId: string; generation: number };

async function visibleKeys(
  caller: TestUser,
  userIds: string[],
): Promise<Array<[string, number]>> {
  const rows = await rpcOk<DirectoryKey[]>(authenticateAs(caller), "get_account_keys", {
    p_user_ids: userIds,
  });
  return rows.map((row): [string, number] => [row.userId, row.generation]);
}

async function departGroup(groupId: string, userId: string): Promise<void> {
  await withPg((db) =>
    db.query("delete from public.group_members where group_id = $1 and user_id = $2", [
      groupId,
      userId,
    ]),
  );
}

describe.skipIf(!isIntegrationTestReady)("get_account_keys for authored facts", () => {
  it("keeps a departed author's generation visible through the expense versions it wrote", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const bobActor = await createE2eeActor(bob);
    await bobActor.createExpense(lunchExpense(groupId, [bob.id, alice.id]));
    await departGroup(groupId, bob.id);

    expect(await visibleKeys(alice, [bob.id])).toEqual([[bob.id, 1]]);
  });

  it("keeps a deleted author's generation visible to members who share its facts", async () => {
    const [alice, carol] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [carol] });
    const carolActor = await createE2eeActor(carol);
    await carolActor.createExpense(lunchExpense(groupId, [carol.id, alice.id]));
    await rpcOk(serviceClient(), "delete_account", { p_user_id: carol.id });

    expect(await visibleKeys(alice, [carol.id])).toEqual([[carol.id, 1]]);
  });

  it("keeps the generation of a member who voided a settlement after leaving", async () => {
    const [alice, bob, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, dave] });
    const settlement = {
      ...payment({ groupId, fromId: bob.id, toUserId: dave.id, amountCents: 800 }),
      allowOverpay: true,
    };
    const bobActor = await createE2eeActor(bob);
    await bobActor.recordSettlement(settlement);
    const daveActor = await createE2eeActor(dave);
    await daveActor.voidSettlement({ groupId, settlementId: settlement.settlementId });
    await departGroup(groupId, dave.id);

    expect(await visibleKeys(alice, [dave.id])).toEqual([[dave.id, 1]]);
  });

  it("keeps a creator's generation visible after its epoch proof outlives the account", async () => {
    const [alice, erin] = await createTestUsers(2);
    await createKeyedGroup({ owner: erin, accepted: [alice] });
    await rpcOk(serviceClient(), "delete_account", { p_user_id: erin.id });

    expect(await visibleKeys(alice, [erin.id])).toEqual([[erin.id, 1]]);
  });

  it("omits authored generations from strangers and from callers who left the group", async () => {
    const [alice, bob, stranger] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    await aliceActor.createExpense(lunchExpense(groupId, [alice.id, bob.id]));

    expect(await visibleKeys(stranger, [alice.id])).toEqual([]);
    expect(await visibleKeys(bob, [alice.id])).toEqual([[alice.id, 1]]);
    await departGroup(groupId, bob.id);
    expect(await visibleKeys(bob, [alice.id])).toEqual([]);
  });

  it("denies anon callers", async () => {
    const [someone] = await createTestUsers(1);
    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    await expect(
      expectRpcError(anon.rpc("get_account_keys", { p_user_ids: [someone.id] })),
    ).resolves.toMatch(/permission denied/i);
  });
});
