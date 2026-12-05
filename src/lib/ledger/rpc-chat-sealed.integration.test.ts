import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { authenticateAs, createGroupWithMembers, createTestUsers, expectRpcError, withPg, type TestUser } from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";

type ChatMessage = { id: string; content: string | null; erased: boolean };

async function rpcOk<T>(client: SupabaseClient, fn: string, args: object): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

describe.skipIf(!isIntegrationTestReady)("sealed chat storage — directory ciphertext", () => {
  let alice: TestUser, bob: TestUser, outsider: TestUser, groupId: string;

  beforeAll(async () => {
    [alice, bob, outsider] = await createTestUsers(3);
    groupId = await createGroupWithMembers(alice, [bob], "Grupo selado");
    await withPg(async (db) => {
      await db.query(
        "insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key) values ($1, 1, $2, $3)",
        [alice.id, Buffer.alloc(32), Buffer.alloc(32)],
      );
      await db.query(
        "insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation) values ($1, 1, $2, $3, $4, 1)",
        [groupId, alice.id, Buffer.alloc(32), Buffer.alloc(64)],
      );
    });
  });

  it("keeps clear send, read and erasure working beside the ciphertext columns", async () => {
    const sent = await rpcOk<ChatMessage>(authenticateAs(alice), "send_message", { p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: "texto claro" });
    const read = await rpcOk<{ messages: ChatMessage[] }>(authenticateAs(bob), "get_conversation_v2", { p_group_id: groupId });
    expect(read.messages).toContainEqual(expect.objectContaining({ id: sent.id, content: "texto claro" }));
    const erased = await rpcOk<ChatMessage>(adminClient!, "erase_chat_message", { p_message_id: sent.id });
    expect(erased).toMatchObject({ id: sent.id, content: null, erased: true });
  });

  it("denies clear sends from outsiders and anonymous callers", async () => {
    const args = { p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: "fora do grupo" };
    expect(await expectRpcError(authenticateAs(outsider).rpc("send_message", args))).toBe("not_a_member");
    await expectRpcError(createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!).rpc("send_message", args));
  });

  it("adds nullable ciphertext columns and validates both key foreign keys", async () => {
    const { columns, keys } = await withPg(async (db) => ({
      columns: (await db.query("select column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'chat_messages' and column_name = any($1::text[]) order by column_name", [["commitment", "ct", "epoch", "sender_generation", "signature"]])).rows,
      keys: (await db.query("select conname, convalidated from pg_constraint where conrelid = 'public.chat_messages'::regclass and contype = 'f' and conname = any($1::text[]) order by conname", [["chat_messages_group_epoch_fk", "chat_messages_sender_generation_fk"]])).rows,
    }));
    expect(columns.map((c) => c.column_name)).toEqual(["commitment", "ct", "epoch", "sender_generation", "signature"]);
    expect(columns.every((c) => c.is_nullable === "YES")).toBe(true);
    expect(keys).toEqual([{ conname: "chat_messages_group_epoch_fk", convalidated: true }, { conname: "chat_messages_sender_generation_fk", convalidated: true }]);
  });

  it("accepts a ciphertext tuple with stored keys and rejects unmatched or contentless rows", async () => {
    const insert = (epoch: number, generation: number, content: string | null) =>
      withPg((db) => db.query("insert into public.chat_messages (client_id, group_id, sender_id, content, epoch, sender_generation, ct, commitment, signature) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [crypto.randomUUID(), groupId, alice.id, content, epoch, generation, Buffer.alloc(70), Buffer.alloc(32), Buffer.alloc(64)]));
    await expect(insert(1, 1, "texto selado")).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert(9, 1, "texto selado")).rejects.toThrow(/chat_messages_group_epoch_fk/);
    await expect(insert(1, 9, "texto selado")).rejects.toThrow(/chat_messages_sender_generation_fk/);
    await expect(insert(1, 1, null)).rejects.toThrow(/chat_messages_erasure_valid/);
  });
});
