import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import type { Database } from "@/shared/backend/database";
import {
  authenticateAs,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  expectMembershipDenied,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";

function anonClient() {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function countRows(sql: string, groupId: string): Promise<number> {
  const result = await withPg((pg) => pg.query<{ n: number }>(sql, [groupId]));
  return result.rows[0].n;
}

const GROUP_COUNT = "select count(*)::int as n from public.groups where id = $1";
const RESERVATION_COUNT = "select count(*)::int as n from public.group_id_reservations where group_id = $1";

async function hardDeleteGroup(groupId: string): Promise<void> {
  await withPg((pg) => pg.query("delete from public.groups where id = $1", [groupId]));
}

describe.skipIf(!isIntegrationTestReady)("group id reservations", () => {
  it("refuses a create_group id after its group is hard-deleted and keeps the reservation", async () => {
    const [ana] = await createTestUsers(1);
    const client = authenticateAs(ana);
    const first = await createGroupArgs(ana, "Primeiro");
    const groupId = first.p_group_id;
    const ack = await rpcDecoded(client, "create_group", first, decodeMutationAck);
    expect(ack.groupId).toBe(groupId);
    expect(await countRows(RESERVATION_COUNT, groupId)).toBe(1);

    await hardDeleteGroup(groupId);
    expect(await countRows(GROUP_COUNT, groupId)).toBe(0);

    const reused = await createGroupArgs(ana, "Reutilizado", [], groupId);
    await expectMembershipDenied(() => client.rpc("create_group", reused), "invalid_argument", groupId);
    expect(await countRows(GROUP_COUNT, groupId)).toBe(0);
  });

  it("refuses a get_or_create_dm id after its DM is hard-deleted", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const client = authenticateAs(ana);
    const groupId = crypto.randomUUID();
    const created = await client.rpc("get_or_create_dm", await dmArgs(ana, bruno.id, groupId));
    expect(created.error).toBeNull();
    expect(created.data).toMatchObject({ groupId, created: true });

    await hardDeleteGroup(groupId);
    const reused = await dmArgs(ana, bruno.id, groupId);
    await expectMembershipDenied(() => client.rpc("get_or_create_dm", reused), "invalid_argument", groupId);
    expect(await countRows(GROUP_COUNT, groupId)).toBe(0);
  });

  it("still creates groups and DMs under fresh ids", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const client = authenticateAs(ana);
    const ack = await rpcDecoded(
      client,
      "create_group",
      await createGroupArgs(ana, "Novo", [bruno.id]),
      decodeMutationAck,
    );
    expect(await countRows(GROUP_COUNT, ack.groupId)).toBe(1);
    expect(await countRows(RESERVATION_COUNT, ack.groupId)).toBe(1);

    const dm = await client.rpc("get_or_create_dm", await dmArgs(ana, bruno.id));
    expect(dm.error).toBeNull();
    expect(dm.data).toMatchObject({ created: true });
  });

  it("keeps the reservation table and reserve_group_id away from anon and authenticated", async () => {
    const [ana] = await createTestUsers(1);
    const anon = anonClient();
    const authed = authenticateAs(ana);
    const results = await Promise.all([
      anon.from("group_id_reservations").select("group_id").limit(1),
      authed.from("group_id_reservations").select("group_id").limit(1),
      anon.rpc("reserve_group_id", { p_group_id: crypto.randomUUID() }),
      authed.rpc("reserve_group_id", { p_group_id: crypto.randomUUID() }),
    ]);
    for (const result of results) {
      expect(result.error?.message).toMatch(/permission denied/i);
    }
  });
});
