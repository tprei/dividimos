import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  readFixtureConversation,
  readFixtureMetadata,
  sealFixtureMessage,
  sendFixtureMessage,
  sendSealedFixture,
} from "@/test/chat-fixture";
import type { SealedActorChat } from "@/test/e2ee-actor-chat";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

const TOMBSTONE = { erased: true, epoch: null, senderGeneration: null, ct: null, commitment: null, signature: null };

async function erase(service: SupabaseClient, messageId: string): Promise<SealedChatRow> {
  return actorRpcValue(await service.rpc("erase_chat_message", { p_message_id: messageId }), decodeSealedChatRow);
}

describe.skipIf(!isIntegrationTestReady)("chat erasure", () => {
  let alice: TestUser;
  let bob: TestUser;
  let outsider: TestUser;
  let groupId: string;
  let first: SealedChatRow;
  let secondSealed: SealedActorChat;
  let second: SealedChatRow;
  let anonClient: SupabaseClient<Database>;
  let service: SupabaseClient;

  beforeAll(async () => {
    if (!adminClient) throw new Error("service role key missing");
    service = adminClient;
    [alice, bob, outsider] = await createTestUsers(3);
    groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo apagados" });
    first = await sendFixtureMessage(alice, { groupId, text: "primeira mensagem" });
    secondSealed = await sealFixtureMessage(bob, { groupId, text: "segunda mensagem" });
    second = await sendSealedFixture(bob, secondSealed);
    const { error } = await authenticateAs(bob).rpc("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: first.id,
    });
    if (error) throw new Error(`mark_read failed: ${error.message}`);
    anonClient = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });

  it("erases the envelope without changing message identity, order, or read watermark", async () => {
    const before = await readFixtureConversation(authenticateAs(alice), groupId, { limit: 1 });
    expect(before.messageCursor).not.toBeNull();

    const erased = await erase(service, first.id);

    expect(erased).toMatchObject({
      ...TOMBSTONE, id: first.id, clientId: first.clientId, createdAt: first.createdAt, senderId: alice.id,
    });
    expect(erased.sender).toMatchObject({ id: alice.id });

    const after = await readFixtureConversation(authenticateAs(alice), groupId, { limit: 1 });

    expect(after.messages).toHaveLength(1);
    expect(after.messages[0]?.id).toBe(second.id);
    expect(after.messageCursor).toEqual(before.messageCursor);
    expect(after.messagesComplete).toBe(before.messagesComplete);
    expect(after.readWatermark).toEqual(before.readWatermark);
  });

  it("keeps the original erased_at when erasing twice", async () => {
    const firstAt = await withPg(async (pg) => {
      const result = await pg.query<{ erased_at: Date }>(
        "select erased_at from chat_messages where id = $1",
        [first.id],
      );
      return result.rows[0]?.erased_at;
    });
    expect(firstAt).not.toBeNull();

    await erase(service, first.id);

    const secondAt = await withPg(async (pg) => {
      const result = await pg.query<{ erased_at: Date }>(
        "select erased_at from chat_messages where id = $1",
        [first.id],
      );
      return result.rows[0]?.erased_at;
    });
    expect(secondAt?.getTime()).toBe(firstAt?.getTime());
  });

  it("broadcasts the erasure to each accepted member's user topic and wakes the group topic", async () => {
    const [host, guest] = await createTestUsers(2);
    const room = await createKeyedGroup({ owner: host, accepted: [guest], name: "Grupo broadcast" });
    const target = await sendFixtureMessage(host, { groupId: room, text: "para o broadcast" });
    await erase(service, target.id);

    const topics = await withPg(async (pg) => {
      const result = await pg.query<{ topic: string; event: string; payload: Record<string, unknown> }>(
        "select topic, event, payload from realtime.messages where topic = any($1) and updated_at > now() - interval '1 minute' order by updated_at desc",
        [[`chat:${room}`, `group:${room}`, `user:${host.id}`, `user:${guest.id}`]],
      );
      return result.rows;
    });

    for (const member of [host, guest]) {
      const tombstone = topics.find(
        (row) =>
          row.topic === `user:${member.id}` &&
          row.event === "sealed_message" &&
          (row.payload.message as { id?: string } | undefined)?.id === target.id,
      );
      expect(tombstone?.payload.group_id).toBe(room);
      expect(actorRpcValue({ data: tombstone?.payload.message, error: null }, decodeSealedChatRow))
        .toMatchObject({ ...TOMBSTONE, id: target.id });
    }
    expect(topics.some((row) => row.topic === `chat:${room}`)).toBe(false);
    const activity = topics.find((row) => row.topic === `group:${room}` && row.event === "chat_activity");
    expect(activity?.payload).toMatchObject({ group_id: room });
  });

  it("returns erasure in history, duplicate send acknowledgement, and last preview", async () => {
    await erase(service, second.id);

    const snapshot = await readFixtureMetadata(authenticateAs(alice), groupId);
    expect(snapshot.lastMessage).toMatchObject({ ...TOMBSTONE, id: second.id, senderId: bob.id });

    const retry = await sendSealedFixture(bob, secondSealed);
    expect(retry).toMatchObject({ ...TOMBSTONE, id: second.id });

    const history = await readFixtureConversation(authenticateAs(bob), groupId);
    expect(history.messages.find((m) => m.id === second.id)?.erased).toBe(true);

    await expect(readFixtureConversation(authenticateAs(outsider), groupId)).rejects.toMatchObject({
      code: "not_a_member",
    });
  });

  it("denies browser roles and rejects an unknown message", async () => {
    const anonError = (await anonClient.rpc("erase_chat_message", {
      p_message_id: first.id,
    })) as RpcResult<unknown>;
    expect(anonError.error?.message).toMatch(/permission denied/i);

    const authError = (await authenticateAs(alice).rpc("erase_chat_message", {
      p_message_id: first.id,
    })) as RpcResult<unknown>;
    expect(authError.error?.message).toMatch(/permission denied/i);

    const unknown = await expectRpcError(
      service.rpc("erase_chat_message", {
        p_message_id: crypto.randomUUID(),
      }),
    );
    expect(unknown).toBe("invalid_argument");

    const nullId = await expectRpcError(
      service.rpc("erase_chat_message", { p_message_id: null }),
    );
    expect(nullId).toBe("invalid_argument");
  });

  it("rejects every partial envelope and erasure combination", async () => {
    const boundary = await sendFixtureMessage(bob, { groupId, text: "borda" });
    const assertRejected = async (sql: string, id: string) => {
      await expect(
        withPg(async (pg) => {
          await pg.query(sql, [id]);
        }),
      ).rejects.toMatchObject({ code: "23514", constraint: "chat_messages_sealed_only" });
    };

    await assertRejected("update chat_messages set erased_at = now() where id = $1", boundary.id);
    await assertRejected("update chat_messages set ct = null where id = $1", boundary.id);
    await assertRejected("update chat_messages set signature = null where id = $1", boundary.id);
    await assertRejected("update chat_messages set ct = substring(ct from 1 for 61) where id = $1", boundary.id);
    await assertRejected("update chat_messages set ct = decode(repeat('00', 8193), 'hex') where id = $1", boundary.id);
    await assertRejected("update chat_messages set erased_at = null where id = $1", first.id);
    await assertRejected("update chat_messages set epoch = 1 where id = $1", first.id);

    await withPg(async (pg) => {
      await pg.query(
        "update chat_messages set ct = null, epoch = null, sender_generation = null, commitment = null," +
          " signature = null, erased_at = now() where id = $1",
        [boundary.id],
      );
    });
    const row = await withPg(async (pg) => {
      const result = await pg.query<{ ct: Buffer | null; erased_at: Date | null }>(
        "select ct, erased_at from chat_messages where id = $1",
        [boundary.id],
      );
      return result.rows[0];
    });
    expect(row?.ct).toBeNull();
    expect(row?.erased_at).not.toBeNull();
  });
});
