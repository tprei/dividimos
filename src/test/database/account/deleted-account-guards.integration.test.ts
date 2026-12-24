import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import type { Database } from "@/shared/backend/database";
import { toPgBytea } from "@/shared/kernel/bytes";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createGroupArgs,
  createTestUsers,
  expectMembershipDenied,
  expectRpcError,
  withPg,
  type KeyedCreateArgs,
  type TestUser,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

const SEALED = `v1.k1.${"A".repeat(16)}.${"A".repeat(22)}`;

function ciphertext(): string {
  return toPgBytea(crypto.getRandomValues(new Uint8Array(100)));
}

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

async function insertRoom(room: {
  id: string;
  hostId: string;
  participantId: string;
  ordinal: number;
}): Promise<void> {
  await withPg(async (pg) => {
    await pg.query(
      "insert into public.assignment_rooms (id, host_user_id, group_target, header_ct, summary_ct) values ($1, $2, $3::jsonb, $4, $5)",
      [room.id, room.hostId, JSON.stringify({ kind: "new" }), ciphertext(), ciphertext()],
    );
    await pg.query(
      "insert into public.assignment_room_participants (room_id, id, ordinal, person_ct, user_id) values ($1, $2, 0, $3, $4)",
      [room.id, room.participantId, ciphertext(), room.hostId],
    );
    for (let i = 1; i < room.ordinal; i++) {
      await pg.query(
        "insert into public.assignment_room_participants (room_id, id, ordinal, person_ct) values ($1, $2, $3, $4)",
        [room.id, crypto.randomUUID(), i, ciphertext()],
      );
    }
    await pg.query(
      "insert into public.assignment_room_items (room_id, id, ordinal, draft_ct, quantity_milliunits) values ($1, $2, 0, $3, 1000)",
      [room.id, crypto.randomUUID(), ciphertext()],
    );
  });
}

describe.skipIf(!isIntegrationTestReady)("deleted account guards", () => {
  let alice: TestUser;
  let deleted: TestUser;
  let deletedCreate: KeyedCreateArgs;
  let service: SupabaseClient;

  beforeAll(async () => {
    if (!adminClient) throw new Error("service role key missing");
    service = adminClient;
    [alice, deleted] = await createTestUsers(2);
    deletedCreate = await createGroupArgs(deleted, "Grupo novo");
    await withPg(async (pg) => {
      const result = await pg.query(
        "update public.users set deleted_at = now() where id = $1 returning id",
        [deleted.id],
      );
      if (result.rowCount !== 1) throw new Error("failed to mark user deleted");
    });
  });

  it("blocks profile, onboarding, bootstrap, and group creation for a deleted identity", async () => {
    const authed = authenticateAs(deleted);

    await expect(
      rpcErrorCode(authed, "update_profile", { p_name: "Novo nome" }),
    ).resolves.toBe("account_deleted");

    await expect(
      rpcErrorCode(authed, "complete_onboarding", {
        p_handle: "deleted_handle",
        p_name: "Deleted",
        p_pix_ct: toPgBytea(new Uint8Array(100)),
      }),
    ).resolves.toBe("account_deleted");

    await expect(
      rpcErrorCode(authed, "bootstrap_ledger", { p_chat_version: 1 }),
    ).resolves.toBe("account_deleted");

    await expectMembershipDenied(() => authed.rpc("create_group", deletedCreate), "account_deleted", deletedCreate.p_group_id);
  });

  it("does not change ordinary unauthenticated and membership denial codes", async () => {
    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    const anonErase = (await anon.rpc("erase_chat_message", {
      p_message_id: crypto.randomUUID(),
    })) as RpcResult<unknown>;
    expect(anonErase.error?.message).toMatch(/permission denied/i);

    const args = await createGroupArgs(alice, "Grupo");
    await expectMembershipDenied(() => anon.rpc("create_group", args), /permission denied/i, args.p_group_id);

    await expect(
      rpcErrorCode(authenticateAs(alice), "get_group_ledger_metadata", { p_group_id: crypto.randomUUID(), p_chat_version: 1 }),
    ).resolves.toBe("not_a_member");
  });

  it("rejects push registration after deletion and serializes a competing registration", async () => {
    await expect(
      rpcErrorCode(service, "claim_push_subscription", {
        p_user_id: deleted.id,
        p_channel: "web",
        p_endpoint_digest: toPgBytea(crypto.getRandomValues(new Uint8Array(32))),
        p_subscription_encrypted: SEALED,
      }),
    ).resolves.toBe("account_deleted");

    const [racer] = await createTestUsers(1);
    const deleter = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    const registrar = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await deleter.connect();
    await registrar.connect();
    try {
      await deleter.query("begin");
      await deleter.query("update public.users set deleted_at = now() where id = $1", [racer.id]);

      await registrar.query("set lock_timeout = '1s'");
      await expect(
        registrar.query("select public.claim_push_subscription($1, 'web', $2, $3)", [
          racer.id,
          Buffer.from(crypto.getRandomValues(new Uint8Array(32))),
          SEALED,
        ]),
      ).rejects.toThrow(/lock timeout|canceling statement/);

      await deleter.query("commit");
      await expect(
        registrar.query("select public.claim_push_subscription($1, 'web', $2, $3)", [
          racer.id,
          Buffer.from(crypto.getRandomValues(new Uint8Array(32))),
          SEALED,
        ]),
      ).rejects.toThrow(/account_deleted/);
    } finally {
      await registrar.end().catch(() => {});
      await deleter.end().catch(() => {});
    }
  });

  it("permits only the exact room tombstone transition for a deleted user", async () => {
    const activeRoom = crypto.randomUUID();
    const activeParticipant = crypto.randomUUID();
    await insertRoom({
      id: activeRoom,
      hostId: alice.id,
      participantId: activeParticipant,
      ordinal: 1,
    });

    await withPg(async (pg) => {
      await expect(
        pg.query(
          "update public.assignment_room_participants set person_ct = $2 where id = $1",
          [activeParticipant, ciphertext()],
        ),
      ).rejects.toThrow(/assignment_room_participant_identity_immutable/);
      await expect(
        pg.query(
          "update public.assignment_room_participants set removed_at = now() where id = $1",
          [activeParticipant],
        ),
      ).rejects.toThrow(/assignment_room_participant_identity_immutable/);
      await expect(
        pg.query(
          "update public.assignment_room_participants set person_ct = null, identity_erased_at = now(), removed_at = now() where id = $1",
          [activeParticipant],
        ),
      ).rejects.toThrow(/assignment_room_participant_identity_immutable/);
    });

    const deletedRoom = crypto.randomUUID();
    const deletedParticipant = crypto.randomUUID();
    await insertRoom({
      id: deletedRoom,
      hostId: deleted.id,
      participantId: deletedParticipant,
      ordinal: 1,
    });

    await withPg(async (pg) => {
      const result = await pg.query(
        "update public.assignment_room_participants set person_ct = null, identity_erased_at = now(), removed_at = now() where id = $1 returning removed_at",
        [deletedParticipant],
      );
      expect(result.rowCount).toBe(1);
    });

    await withPg(async (pg) => {
      await expect(
        pg.query(
          "update public.assignment_room_participants set person_ct = $2 where id = $1",
          [deletedParticipant, ciphertext()],
        ),
      ).rejects.toThrow(/assignment_room_participant_identity_immutable/);
      await expect(
        pg.query(
          "update public.assignment_room_participants set user_id = $2 where id = $1",
          [deletedParticipant, alice.id],
        ),
      ).rejects.toThrow(/assignment_room_participant_identity_immutable/);
      await expect(
        pg.query(
          "update public.assignment_room_items set draft_ct = $2 where room_id = $1",
          [deletedRoom, ciphertext()],
        ),
      ).rejects.toThrow(/assignment_room_item_identity_immutable/);
      await expect(
        pg.query(
          "update public.assignment_rooms set header_ct = $2 where id = $1",
          [deletedRoom, ciphertext()],
        ),
      ).rejects.toThrow(/assignment_room_identity_immutable/);
    });
  });
});
