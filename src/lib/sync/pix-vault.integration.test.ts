import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  authenticateAs,
  createAcceptedGroupBySql,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const BLOB = (bytes: number) => `\\x${"ab".repeat(bytes)}`;

async function rawRpcError(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(client.rpc(fn, args));
}

async function registerTestKeys(user: { id: string }): Promise<number> {
  return withPg(async (client) => {
    await client.query(
      `insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key)
       select $1, 1, extensions.gen_random_bytes(32), extensions.gen_random_bytes(32)
       where not exists (select 1 from public.account_keys where user_id = $1)`,
      [user.id],
    );
    const { rows } = await client.query<{ generation: number }>(
      "select generation from public.account_keys where user_id = $1 and superseded_at is null",
      [user.id],
    );
    if (rows.length === 0) throw new Error(`user ${user.id} has keys but no active generation`);
    return rows[0].generation;
  });
}

async function createKeyedGroup({ owner, accepted }: { owner: TestUser; accepted: TestUser[] }): Promise<string> {
  const generation = await registerTestKeys(owner);
  const groupId = await createAcceptedGroupBySql(owner, accepted);
  await withPg(async (client) => {
    await client.query(
      `insert into public.group_epochs (group_id, epoch, created_by, creator_generation, commitment, signature)
       values ($1, 1, $2, $3, extensions.gen_random_bytes(32), extensions.gen_random_bytes(64))`,
      [groupId, owner.id, generation],
    );
    await client.query("update public.groups set current_epoch = 1 where id = $1", [groupId]);
  });
  return groupId;
}

describe.skipIf(!isIntegrationTestReady)("pix vault", () => {
  it("enforces the ciphertext bounds, the epoch and the table foreign keys", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    const generation = await registerTestKeys(ana);

    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(0), p_account_generation: generation })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(1025), p_account_generation: generation })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: 0 })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: null })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 0, p_ct: BLOB(100), p_own_ct: BLOB(100) }))
      .toBe("invalid_argument");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 2, p_ct: BLOB(100), p_own_ct: BLOB(100) }))
      .toBe("stale_epoch");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(1025), p_own_ct: BLOB(100) }))
      .toBe("invalid_argument");
    expect((await client.rpc("put_my_pix", { p_ct: BLOB(100), p_account_generation: generation })).error).toBeNull();
    await expect(client.rpc("put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100), p_own_ct: BLOB(100) }))
      .resolves.toMatchObject({ data: null });

    await expect(withPg((db) =>
      db.query("insert into public.group_member_pix (group_id, user_id, epoch, ct) values ($1, $2, 99, $3)",
        [groupId, bruno.id, Buffer.from("ab")]))).rejects.toMatchObject({ code: "23503" });
  });

  it("rate limits own vault reads per caller", async () => {
    const [ana] = await createTestUsers(1);
    const client = authenticateAs(ana);

    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect((await client.rpc("get_my_pix")).error).toBeNull();
    }
    expect(await rawRpcError(client, "get_my_pix", {})).toBe("pix_rate_limited");
  });
});
