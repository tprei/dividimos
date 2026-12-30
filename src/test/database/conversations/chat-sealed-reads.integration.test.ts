import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { JsonObject } from "@/shared/kernel/wire";
import {
  decodeSealedGroupLedgerMetadata,
  decodeSealedLedgerBootstrap,
} from "@/groups/infrastructure/group-metadata-wire";
import {
  decodeSealedLedgerConversation,
  type SealedLedgerConversation,
} from "@/conversations/infrastructure/conversation-wire";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import { conversationArgs } from "@/test/chat-fixture";
import type { ActorChat } from "@/test/e2ee-actor-chat";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestChatActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type KeyedInviteArgs,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { PageCursor } from "@/shared/kernel/page";

type Cursors = { message: PageCursor | null; event: PageCursor | null };

const FIRST: Cursors = { message: null, event: null };
const TIE_AT = "2026-11-20T12:00:00.123456Z";

function pageArgs(groupId: string, limit: number, cursors: Cursors) {
  return conversationArgs(groupId, { limit, ...cursors });
}

function record(value: unknown, label: string): Record<string, unknown> {
  const parsed = JsonObject.safeParse(value);
  if (!parsed.success) throw new Error(`${label}: expected a JSON object`);
  return parsed.data;
}

describe.skipIf(!isIntegrationTestReady)("sealed chat reads — versioned conversation, metadata and bootstrap", () => {
  const clients = new Map<string, SupabaseClient>();

  function kept<T>(map: Map<string, T>, user: TestUser, create: () => T): T {
    const held = map.get(user.id);
    if (held !== undefined) return held;
    const created = create();
    map.set(user.id, created);
    return created;
  }

  const clientOf = (user: TestUser): SupabaseClient => kept(clients, user, () => authenticateAs(user));
  const chatOf = async (user: TestUser): Promise<ActorChat> => (await createTestChatActor(user)).chat;

  async function freshKeyedGroup(owner: TestUser, accepted: readonly TestUser[]): Promise<string> {
    const groupId = crypto.randomUUID();
    const args = await createGroupArgs(
      owner,
      "Leituras seladas",
      accepted.map((member) => member.id),
      groupId,
    );
    await rpcDecoded(clientOf(owner), "create_group", args, decodeMutationAck);
    await Promise.all(accepted.map((member) => acceptInvitation(member, groupId)));
    return groupId;
  }

  async function invite(owner: TestUser, groupId: string, invitee: TestUser): Promise<void> {
    const ownerActor = await createE2eeActor(owner);
    const args: KeyedInviteArgs = {
      p_group_id: groupId,
      p_user_id: invitee.id,
      p_wraps: await ownerActor.wrapEpochs(groupId, [(await chatOf(invitee)).publicKey()]),
    };
    await rpcDecoded(ownerActor.client, "invite_member", args, decodeMutationAck);
  }

  async function send(user: TestUser, groupId: string, text: string): Promise<SealedChatRow> {
    const seal = await (await chatOf(user)).seal({ groupId, text });
    return actorRpcValue(await clientOf(user).rpc("send_message", seal.args), decodeSealedChatRow);
  }

  async function ok(user: TestUser, fn: string, args: Record<string, unknown>): Promise<void> {
    const { error } = await clientOf(user).rpc(fn, args);
    expect(error).toBeNull();
  }

  async function call(
    user: TestUser,
    fn: string,
    args: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const { data, error } = await clientOf(user).rpc(fn, args);
    if (error !== null) throw new Error(`${fn}: ${error.message}`);
    return record(data, fn);
  }

  const page = async (
    user: TestUser,
    groupId: string,
    limit: number,
    cursors = FIRST,
  ): Promise<SealedLedgerConversation> =>
    actorRpcValue(
      await clientOf(user).rpc("get_ledger_conversation", pageArgs(groupId, limit, cursors)),
      decodeSealedLedgerConversation,
    );
  const metadata = async (user: TestUser, groupId: string) =>
    actorRpcValue(
      await clientOf(user).rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
      decodeSealedGroupLedgerMetadata,
    );
  const bootstrap = async (user: TestUser) =>
    actorRpcValue(await clientOf(user).rpc("bootstrap_ledger", { p_chat_version: 1 }), decodeSealedLedgerBootstrap);
  const directory = async (viewer: TestUser, subject: TestUser) =>
    actorRpcValue(
      await clientOf(viewer).rpc("get_account_keys", { p_user_ids: [subject.id] }),
      decodeDirectoryKeyRows,
    ).map(({ userId, generation }) => ({ userId, generation }));

  it("pages tied messages and structural events on independent cursors with exact completion flags", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await freshKeyedGroup(alice, [bob, carol]);
    const sent: SealedChatRow[] = [];
    for (const [index, author] of [bob, alice, carol, bob, alice].entries()) {
      sent.push(await send(author, groupId, `empate ${index}`));
    }
    await withPg(async (db) => {
      await db.query("update public.chat_messages set created_at = $2 where group_id = $1", [groupId, TIE_AT]);
      await db.query("update public.group_events set created_at = $2 where group_id = $1", [groupId, TIE_AT]);
    });

    const whole = await page(bob, groupId, 100);
    expect(whole.messages.map(({ id }) => id)).toEqual(
      sent
        .map(({ id }) => id)
        .sort()
        .reverse(),
    );
    expect(new Set(whole.messages.map(({ createdAt }) => createdAt)).size).toBe(1);
    expect(whole.messages.every((row) => !row.erased && !("content" in row))).toBe(true);
    expect([whole.messagesComplete, whole.messageCursor, whole.eventsComplete, whole.eventCursor]).toEqual([
      true,
      null,
      true,
      null,
    ]);
    expect(whole.events.length).toBeGreaterThan(2);
    expect(new Set(whole.events.map(({ createdAt }) => createdAt)).size).toBe(1);
    expect(whole.events.map(({ id }) => id)).toEqual(whole.events.map(({ id }) => id).sort((a, b) => b - a));

    const exact = await page(bob, groupId, sent.length);
    expect([exact.messages.length, exact.messagesComplete, exact.messageCursor]).toEqual([sent.length, true, null]);

    const first = await page(bob, groupId, 2);
    expect(first.messages).toEqual(whole.messages.slice(0, 2));
    expect([first.messagesComplete, first.messageCursor]).toEqual([
      false,
      { createdAt: first.messages[1]!.createdAt, id: first.messages[1]!.id },
    ]);
    expect(first.events).toEqual(whole.events.slice(0, 2));
    expect(first.eventsComplete).toBe(false);
    expect(first.eventCursor?.id).toBe(String(first.events[1]!.id));

    const messages = [...first.messages];
    let messageCursor = first.messageCursor;
    while (messageCursor !== null) {
      const next = await page(bob, groupId, 2, { message: messageCursor, event: null });
      expect([next.events, next.eventCursor, next.eventsComplete]).toEqual([first.events, first.eventCursor, false]);
      expect(next.messagesComplete).toBe(next.messageCursor === null);
      messages.push(...next.messages);
      messageCursor = next.messageCursor;
    }
    expect(messages).toEqual(whole.messages);

    const events = [...first.events];
    let eventCursor = first.eventCursor;
    while (eventCursor !== null) {
      const next = await page(bob, groupId, 2, { message: null, event: eventCursor });
      expect([next.messages, next.messageCursor, next.messagesComplete]).toEqual([
        first.messages,
        first.messageCursor,
        false,
      ]);
      expect(next.eventsComplete).toBe(next.eventCursor === null);
      events.push(...next.events);
      eventCursor = next.eventCursor;
    }
    expect(events).toEqual(whole.events);
  }, 180_000);

  it("keeps the tied watermark, protected preview and unread counts per accepted, invited and outsider viewer", async () => {
    const [alice, bob, carol, dave] = await createTestUsers(4);
    const groupId = await freshKeyedGroup(alice, [bob]);
    await invite(alice, groupId, carol);
    const texts = new Map<string, string>();
    const fromBob: SealedChatRow[] = [];
    for (const text of ["primeira", "segunda", "terceira"]) {
      const row = await send(bob, groupId, text);
      fromBob.push(row);
      texts.set(row.id, text);
    }
    const own = await send(alice, groupId, "minha");
    texts.set(own.id, "minha");
    await withPg((db) =>
      db.query("update public.chat_messages set created_at = $2 where group_id = $1", [groupId, TIE_AT]),
    );
    const bobIds = fromBob.map(({ id }) => id).sort();
    const middle = bobIds[1]!;

    await ok(alice, "mark_read", { p_group_id: groupId, p_last_read_message_id: middle });
    await ok(alice, "mark_read", { p_group_id: groupId, p_last_read_message_id: bobIds[0]! });
    expect(
      await expectRpcError(clientOf(alice).rpc("mark_read", { p_group_id: groupId, p_last_read_message_id: own.id })),
    ).toBe("invalid_argument");

    const read = await page(alice, groupId, 100);
    const newest = read.messages[0]!;
    expect(read.readWatermark).toEqual({ lastReadAt: newest.createdAt, lastReadMessageId: middle });

    const raw = await call(alice, "get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 });
    expect(Object.keys(record(raw.lastMessage, "lastMessage"))).not.toContain("content");
    const aliceMeta = actorRpcValue({ data: raw, error: null }, decodeSealedGroupLedgerMetadata);
    expect(aliceMeta.lastMessage).toEqual(newest);
    expect(aliceMeta.unreadCount).toBe(1);
    expect((await (await chatOf(alice)).open(newest)).content).toBe(texts.get(newest.id));

    const bobMeta = await metadata(bob, groupId);
    expect([bobMeta.lastMessage, bobMeta.unreadCount]).toEqual([newest, 1]);

    const sealedBoot = await call(alice, "bootstrap_ledger", { p_chat_version: 1 });
    expect(record(sealedBoot.me, "me")).toMatchObject({ id: alice.id });
    for (const [fn, args] of [
      ["get_group_ledger_metadata", { p_group_id: groupId }],
      ["bootstrap_ledger", {}],
      ["get_ledger_conversation", { p_group_id: groupId, p_limit: 100 }],
    ] as const) {
      expect((await clientOf(alice).rpc(fn, args)).error?.code).toBe("PGRST202");
    }
    expect((await bootstrap(alice)).groups).toEqual([aliceMeta]);

    const invitedMeta = await metadata(carol, groupId);
    expect([invitedMeta.lastMessage, invitedMeta.unreadCount, invitedMeta.lastActivityAt]).toEqual([null, 0, null]);
    expect(invitedMeta.members.map(({ userId }) => userId).sort()).toEqual([alice.id, carol.id].sort());
    expect((await bootstrap(carol)).groups).toEqual([invitedMeta]);
    expect(await expectRpcError(clientOf(carol).rpc("get_ledger_conversation", pageArgs(groupId, 10, FIRST)))).toBe(
      "not_a_member",
    );
    expect(
      await expectRpcError(clientOf(carol).rpc("mark_read", { p_group_id: groupId, p_last_read_message_id: middle })),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(clientOf(dave).rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 })),
    ).toBe("not_a_member");
    expect(await expectRpcError(clientOf(dave).rpc("get_ledger_conversation", pageArgs(groupId, 10, FIRST)))).toBe(
      "not_a_member",
    );
    expect((await bootstrap(dave)).groups).toEqual([]);

    const refused: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["bootstrap_ledger", { p_chat_version: 2 }],
      ["get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 2 }],
      ["get_ledger_conversation", { ...pageArgs(groupId, 10, FIRST), p_chat_version: 2 }],
      ["get_ledger_conversation", { ...pageArgs(groupId, 10, FIRST), p_message_before_id: middle }],
      ["get_ledger_conversation", pageArgs(groupId, 101, FIRST)],
    ];
    for (const [fn, args] of refused) {
      expect(await expectRpcError(clientOf(alice).rpc(fn, args))).toBe("invalid_argument");
    }
    expect((await page(alice, groupId, 100)).readWatermark).toEqual(read.readWatermark);
  }, 180_000);

  it("filters blocked senders before the limit, keeps room cards and serves departed senders' historical keys", async () => {
    const [alice, bob, carol, dan, erin, frank] = await createTestUsers(6);
    const groupId = await freshKeyedGroup(alice, [bob, carol, dan]);
    await invite(alice, groupId, erin);
    const historical = await send(dan, groupId, "antes de sair");
    const fromBob = [await send(bob, groupId, "bob um"), await send(bob, groupId, "bob dois")];
    const fromCarol: SealedChatRow[] = [];
    for (const text of ["carol um", "carol dois", "carol três"]) fromCarol.push(await send(carol, groupId, text));
    await ok(alice, "block_user", { p_user_id: carol.id });
    await ok(carol, "block_user", { p_user_id: dan.id });

    const room = await openActorRoom(await createE2eeActor(alice), {
      hostName: alice.name,
      groupTarget: { kind: "existing", groupId },
      header: {
        title: "Conta do grupo",
        occurredOn: "2026-11-27",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pizza",
          quantityMilliunits: 1_000,
          unitPriceCents: 4_500,
          totalPriceCents: 4_500,
          splitMode: "per_unit",
        },
      ],
    });
    actorRpcValue(
      await clientOf(alice).rpc("announce_assignment_room", { p_room_id: room.roomId }),
      decodeAnnounceRoomResult,
    );

    const danKey = [{ userId: dan.id, generation: (await chatOf(dan)).publicKey().generation }];
    expect(await directory(carol, dan)).toEqual(danKey);
    expect(await directory(erin, dan)).toEqual(danKey);
    expect(await directory(frank, dan)).toEqual([]);

    await ok(alice, "remove_member", { p_group_id: groupId, p_user_id: dan.id });
    expect(await directory(bob, dan)).toEqual(danKey);
    expect(await directory(alice, dan)).toEqual(danKey);
    expect(await directory(carol, dan)).toEqual([]);
    expect(await directory(erin, dan)).toEqual([]);
    expect(await directory(frank, dan)).toEqual([]);

    const bobAll = await page(bob, groupId, 100);
    expect(bobAll.messages.at(-1)).toEqual(historical);
    expect((await (await chatOf(bob)).open(historical)).content).toBe("antes de sair");
    const bobFirst = await page(bob, groupId, 3);
    expect(bobFirst.messages).toEqual([...fromCarol].reverse());
    expect(bobFirst.messagesComplete).toBe(false);

    const aliceFirst = await page(alice, groupId, 3);
    expect(aliceFirst.messages).toEqual([fromBob[1], fromBob[0], historical]);
    expect([aliceFirst.messagesComplete, aliceFirst.messageCursor]).toEqual([true, null]);
    expect((await page(carol, groupId, 100)).messages.map(({ id }) => id)).toEqual(
      [...fromBob, ...fromCarol].map(({ id }) => id).reverse(),
    );

    const aliceMeta = await metadata(alice, groupId);
    expect([aliceMeta.lastMessage, aliceMeta.unreadCount]).toEqual([fromBob[1], 3]);
    expect(aliceMeta.formerMembers.map(({ id }) => id)).toEqual([dan.id]);
    const bobMeta = await metadata(bob, groupId);
    expect([bobMeta.lastMessage, bobMeta.unreadCount]).toEqual([fromCarol[2], 4]);
    const carolMeta = await metadata(carol, groupId);
    expect([carolMeta.lastMessage, carolMeta.unreadCount]).toEqual([fromCarol[2], 2]);

    const opened = bobAll.events.find(({ kind }) => kind === "assignment_room_opened");
    expect([opened?.assignmentRoom?.id, opened?.assignmentRoomAccess]).toEqual([room.roomId, "none"]);
    const hidden = (await page(carol, groupId, 100)).events.find(({ kind }) => kind === "assignment_room_opened");
    expect([hidden?.assignmentRoom, hidden?.assignmentRoomAccess]).toEqual([null, "none"]);
  }, 180_000);
});
