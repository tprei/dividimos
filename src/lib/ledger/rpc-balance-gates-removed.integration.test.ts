import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createTestUsers, createE2eeActor, withPg } from "@/test/integration-helpers";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface ArchiveAck {
  groupId: string;
  archivedAt: string | null;
}

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as {
    data: T | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`RPC ${fn} failed: ${error.message}`);
  }
  return data as T;
}

describe.skipIf(!isIntegrationTestReady)(
  "balance gates removed from archive, delete, and nudge",
  () => {
    it("archives a member with open balances and keeps the flag across another member's expense", async () => {
      const [alice, bob] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Arquivo com saldo" });
      const [aliceActor, bobActor] = await Promise.all([
        createE2eeActor(alice),
        createE2eeActor(bob),
      ]);

      await aliceActor.createExpense(lunchExpense(groupId, [alice.id, bob.id]));
      await expectActorsAgree([aliceActor, bobActor], groupId);

      const archiveAck = await rpc<ArchiveAck>(aliceActor.client, "archive_group", {
        p_group_id: groupId,
      });
      expect(typeof archiveAck.archivedAt).toBe("string");

      await bobActor.createExpense(lunchExpense(groupId, [bob.id, alice.id]));
      await expectActorsAgree([aliceActor, bobActor], groupId);

      const { rows } = await withPg(async (pg) =>
        pg.query<{ archived_at: string | null }>(
          "select archived_at::text as archived_at from public.group_members where group_id = $1 and user_id = $2",
          [groupId, alice.id],
        ),
      );
      expect(rows[0]?.archived_at).not.toBeNull();

      const unarchiveAck = await rpc<ArchiveAck>(aliceActor.client, "unarchive_group", {
        p_group_id: groupId,
      });
      expect(unarchiveAck.archivedAt).toBeNull();

      const { rows: reopened } = await withPg(async (pg) =>
        pg.query<{ archived_at: string | null }>(
          "select archived_at::text as archived_at from public.group_members where group_id = $1 and user_id = $2",
          [groupId, alice.id],
        ),
      );
      expect(reopened[0]?.archived_at).toBeNull();
    });

    it("deletes an unshared solo group that owes a guest", async () => {
      const [alice] = await createTestUsers(1);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [], name: "Solo com convidado" });
      const aliceActor = await createE2eeActor(alice);

      const guestId = crypto.randomUUID();
      await aliceActor.createExpense(lunchExpenseWithGuest({ groupId, payerId: alice.id, guestId }));
      await expectActorsAgree([aliceActor], groupId);

      const ack = await rpc<{ groupId: string }>(aliceActor.client, "delete_group", {
        p_group_id: groupId,
      });
      expect(ack.groupId).toBe(groupId);

      const { rows } = await withPg(async (pg) =>
        pg.query<{ count: string }>(
          "select count(*)::text as count from public.groups where id = $1",
          [groupId],
        ),
      );
      expect(rows[0]?.count).toBe("0");
    });

    it("delivers a debtor nudge with an empty payload between members with an open edge", async () => {
      const [alice, bob] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Nudge cripto" });
      const [aliceActor, bobActor] = await Promise.all([
        createE2eeActor(alice),
        createE2eeActor(bob),
      ]);

      await aliceActor.createExpense(lunchExpense(groupId, [alice.id, bob.id]));
      await expectActorsAgree([aliceActor, bobActor], groupId);

      const ack = await rpc<{ groupId: string; eventId: number }>(bobActor.client, "send_nudge", {
        p_group_id: groupId,
        p_user_id: alice.id,
      });
      expect(ack.groupId).toBe(groupId);

      const { rows } = await withPg(async (pg) =>
        pg.query<{ payload: Record<string, never> }>(
          "select payload from public.group_events where id = $1",
          [ack.eventId],
        ),
      );
      expect(rows[0]?.payload).toEqual({});
    });
  },
);
