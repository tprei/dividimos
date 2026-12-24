import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import {
  conversationArgs, conversationRpc, openFixtureMessage, readFixtureBootstrap, readFixtureConversation, readFixtureMetadata,
  sendFixtureMessage,
} from "@/test/chat-fixture";
import type { SealedChatRow } from "@/groups/infrastructure/message-wire";
import type { PageCursor } from "@/shared/kernel/page";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function conversation(client: SupabaseClient, groupId: string, before?: PageCursor, limit = 50) {
  return readFixtureConversation(client, groupId, { limit, message: before });
}

async function send(user: TestUser, groupId: string, text: string): Promise<SealedChatRow> {
  return sendFixtureMessage(user, { groupId, text });
}

interface SeededMessage {
  id: string;
  senderId: string;
  createdAt: Date;
}

/** Seals a chat message through the fixture path, then pins its created_at to an exact timestamp. */
async function seedMessage(
  groupId: string,
  sender: TestUser,
  createdAt: Date,
  ordinal: number,
): Promise<SeededMessage> {
  const message = await sendFixtureMessage(sender, { groupId, text: `s${ordinal}` });
  await withPg(async (client) => {
    await client.query("update public.chat_messages set created_at = $2 where id = $1", [message.id, createdAt]);
  });
  return { id: message.id, senderId: sender.id, createdAt };
}

const ledgerPreview = async (viewer: TestUser, groupId: string) => {
  const sealed = await readFixtureMetadata(authenticateAs(viewer), groupId);
  return { ...sealed, lastMessage: sealed.lastMessage && (await openFixtureMessage(viewer, sealed.lastMessage)) };
};

describe.skipIf(!isIntegrationTestReady)("blocked chat reads — history", () => {
  it("hides blocked senders from the blocker but not the reverse viewer or a third member", async () => {
    const [ana, bruno, carol] = await createTestUsers(3);
    const anaClient = authenticateAs(ana);
    const brunoClient = authenticateAs(bruno);
    const carolClient = authenticateAs(carol);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carol], name: "Grupo leitura" });

    await send(ana, groupId, "da ana");
    await send(bruno, groupId, "do bruno");
    await send(carol, groupId, "da carol");

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });

    const seenByAna = await conversation(anaClient, groupId);
    const openedByAna = await Promise.all(seenByAna.messages.map((message) => openFixtureMessage(ana, message)));
    expect(openedByAna.map((message) => message.content)).toEqual([
      "da carol",
      "da ana",
    ]);

    const seenByBruno = await conversation(brunoClient, groupId);
    const openedByBruno = await Promise.all(seenByBruno.messages.map((message) => openFixtureMessage(bruno, message)));
    expect(openedByBruno.map((message) => message.content)).toEqual([
      "da carol",
      "do bruno",
      "da ana",
    ]);

    const seenByCarol = await conversation(carolClient, groupId);
    const openedByCarol = await Promise.all(seenByCarol.messages.map((message) => openFixtureMessage(carol, message)));
    expect(openedByCarol.map((message) => message.content)).toEqual([
      "da carol",
      "do bruno",
      "da ana",
    ]);
  });

  it("filters before pagination with equal timestamps and hidden rows across page boundaries", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo paginado" });

    const at = new Date("2026-09-20T12:00:00Z");
    const seeded: SeededMessage[] = [];
    const order = [bruno, ana, bruno, ana, bruno, ana];
    for (let index = 0; index < order.length; index += 1) {
      seeded.push(
        await seedMessage(groupId, order[index], at, index + 1),
      );
    }

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });

    const visibleIds = seeded
      .filter((message) => message.senderId === ana.id)
      .map((message) => message.id)
      .sort();

    const page1 = await conversation(anaClient, groupId, undefined, 2);
    expect(page1.messages.map((message) => message.id)).toEqual([
      visibleIds[2],
      visibleIds[1],
    ]);
    expect(page1.messagesComplete).toBe(false);
    expect(page1.messageCursor?.id).toBe(visibleIds[1]);
    expect(page1.messageCursor).not.toBeNull();

    const page2 = await conversation(
      anaClient,
      groupId,
      page1.messageCursor!,
      2,
    );
    expect(page2.messages.map((message) => message.id)).toEqual([visibleIds[0]]);
    expect(page2.messagesComplete).toBe(true);
    expect(page2.messageCursor).toBeNull();

    await rpcOk(anaClient, "unblock_user", { p_user_id: bruno.id });

    const restoredPage1 = await conversation(anaClient, groupId, undefined, 2);
    const restoredPage2 = await conversation(
      anaClient,
      groupId,
      restoredPage1.messageCursor!,
      2,
    );
    const restoredPage3 = await conversation(
      anaClient,
      groupId,
      restoredPage2.messageCursor!,
      2,
    );
    const restoredIds = [
      ...restoredPage1.messages.map((message) => message.id),
      ...restoredPage2.messages.map((message) => message.id),
      ...restoredPage3.messages.map((message) => message.id),
    ];
    expect(new Set(restoredIds).size).toBe(6);
    expect(restoredPage3.messagesComplete).toBe(true);
    expect(restoredPage3.messageCursor).toBeNull();
  });

  it("returns empty complete history and null preview when every message is hidden", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo silencioso" });

    await send(bruno, groupId, "só eu");

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });

    const seen = await conversation(anaClient, groupId);
    expect(seen.messages).toEqual([]);
    expect(seen.messagesComplete).toBe(true);
    expect(seen.messageCursor).toBeNull();

    const view = await ledgerPreview(ana, groupId);
    expect(view.lastMessage).toBeNull();
    expect(view.unreadCount).toBe(0);
  });

  it("counts only visible unread messages around an existing read watermark", async () => {
    const [ana, bruno, carol] = await createTestUsers(3);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carol], name: "Grupo não lidas" });

    const first = await send(carol, groupId, "primeira");
    await rpcOk(anaClient, "mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: first.id,
    });
    await send(carol, groupId, "segunda");

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });
    await send(bruno, groupId, "terceira");

    const view = await ledgerPreview(ana, groupId);
    expect(view.unreadCount).toBe(1);
    expect(view.lastMessage?.content).toBe("segunda");

    const seen = await conversation(anaClient, groupId);
    const openedByAna = await Promise.all(seen.messages.map((message) => openFixtureMessage(ana, message)));
    expect(openedByAna.map((message) => message.content)).toEqual([
      "segunda",
      "primeira",
    ]);
  });

  it("chooses the latest visible preview and ignores hidden chat-only activity ordering", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo atividade" });

    await (await createE2eeActor(ana)).createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });

    const groupAt = new Date("2026-09-21T09:00:00Z");
    const eventAt = new Date("2026-09-21T10:00:00Z");
    const visibleAt = new Date("2026-09-21T10:30:00Z");
    await withPg(async (client) => {
      await client.query("update public.groups set created_at = $2 where id = $1", [
        groupId,
        groupAt,
      ]);
      await client.query(
        "update public.group_events set created_at = $2 where group_id = $1",
        [groupId, eventAt],
      );
    });
    await send(ana, groupId, "visível");
    await withPg(async (client) => {
      await client.query(
        "update public.chat_messages set created_at = $2 where group_id = $1 and sender_id = $3",
        [groupId, visibleAt, ana.id],
      );
    });
    const hiddenAt = new Date("2026-09-21T11:00:00Z");
    await seedMessage(groupId, bruno, hiddenAt, 900);

    const view = await ledgerPreview(ana, groupId);
    expect(view.lastMessage?.content).toBe("visível");
    expect(view.lastMessage?.senderId).toBe(ana.id);
    expect(new Date(view.lastActivityAt!).getTime()).toBe(visibleAt.getTime());

    const seen = await conversation(anaClient, groupId);
    const openedByAna = await Promise.all(seen.messages.map((message) => openFixtureMessage(ana, message)));
    expect(openedByAna.map((message) => message.content)).toEqual(["visível"]);
    expect(seen.messagesComplete).toBe(true);
  });
});

describe.skipIf(!isIntegrationTestReady)("blocked chat reads — finance and invitations", () => {
  it("keeps every member's verified fold, history and events when the blocker hides chat", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(meal);
    const paid = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 300 });
    const settled = await brunoActor.recordSettlement(paid);
    const facts = [expenseFact(meal), paymentFact(paid)];
    const before = await expectActorsAgree([anaActor, brunoActor], groupId, facts);
    const events = async () => (await readFixtureConversation(anaActor.client, groupId)).events;
    const eventsBefore = await events();
    expect(eventsBefore.map((event) => event.id)).toContain(settled.eventId);

    await rpcOk(anaActor.client, "block_user", { p_user_id: bruno.id });
    await send(bruno, groupId, "não aparece");

    expect(await expectActorsAgree([anaActor, brunoActor], groupId, facts)).toEqual(before);
    expect(await events()).toEqual(eventsBefore);
    expect((await anaActor.history(meal.expenseId)).chainValid).toBe(true);
    expect(await readFixtureMetadata(anaActor.client, groupId)).toMatchObject({
      lastMessage: null, unreadCount: 0, lastEventId: settled.eventId,
    });
  });

  it("keeps invited previews empty and rejects unauthorized conversation history", async () => {
    const [ana, bruno, dave] = await createTestUsers(3);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo convite" });

    await send(bruno, groupId, "espiou não");

    const invite = await rpcOk<{ groupId: string }>(
      anaClient, "create_group", await createGroupArgs(ana, "Grupo só convite", [dave.id]),
    );
    const daveClient = authenticateAs(dave);

    const invited = await readFixtureMetadata(daveClient, invite.groupId);
    expect(invited.lastMessage).toBeNull();
    expect(invited.unreadCount).toBe(0);
    expect(invited.lastEventId).toBe(0);
    expect(invited.members.map(({ userId }) => userId).sort()).toEqual([ana.id, dave.id].sort());
    const boot = await readFixtureBootstrap(daveClient);
    expect(boot.groups.find(({ group }) => group.id === invite.groupId)).toEqual(invited);

    expect(
      await expectRpcError(
        Promise.resolve(conversationRpc(daveClient, conversationArgs(groupId))),
      ),
    ).toBe("not_a_member");
  });
});

describe.skipIf(!isIntegrationTestReady)("blocked chat reads — unblock", () => {
  it("restores history preview and unread calculation after unblock", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo retorno" });

    await send(bruno, groupId, "m1");
    await send(bruno, groupId, "m2");

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });
    const blocked = await ledgerPreview(ana, groupId);
    expect(blocked.lastMessage).toBeNull();

    await rpcOk(anaClient, "unblock_user", { p_user_id: bruno.id });

    const restored = await ledgerPreview(ana, groupId);
    expect(restored.lastMessage?.content).toBe("m2");
    expect(restored.unreadCount).toBe(2);

    const seen = await conversation(anaClient, groupId);
    const openedByAna = await Promise.all(seen.messages.map((message) => openFixtureMessage(ana, message)));
    expect(openedByAna.map((message) => message.content)).toEqual(["m2", "m1"]);
  });

  it("renders an erased unblocked message as a tombstone and never resurrects erased text", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo apagado" });

    const message = await send(bruno, groupId, "texto público");

    await rpcOk(anaClient, "block_user", { p_user_id: bruno.id });
    await rpcOk(anaClient, "unblock_user", { p_user_id: bruno.id });
    await adminClient!.rpc("erase_chat_message", { p_message_id: message.id });

    const seen = await conversation(anaClient, groupId);
    const erased = seen.messages.find((entry) => entry.id === message.id);
    expect(erased && (await openFixtureMessage(ana, erased)).content).toBeNull();
    expect(erased?.erased).toBe(true);
  });
});
