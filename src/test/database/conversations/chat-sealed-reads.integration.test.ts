import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import type { SealedChatRow } from "@/groups/infrastructure/message-wire";
import { JsonObject } from "@/shared/kernel/wire";
import { decodeSealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import {
  conversationArgs,
  conversationRpc,
  openFixtureMessage,
  readFixtureBootstrap,
  readFixtureConversation,
  readFixtureMetadata,
  sendFixtureMessage,
  type FixturePage,
} from "@/test/chat-fixture";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  inviteArgs,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const TIE_AT = "2026-11-20T12:00:00.123456Z";

function record(value: unknown, label: string): Record<string, unknown> {
  const parsed = JsonObject.safeParse(value);
  if (!parsed.success) throw new Error(`${label}: expected a JSON object`);
  return parsed.data;
}

describe.skipIf(!isIntegrationTestReady)("sealed chat reads — versioned conversation, metadata and bootstrap", () => {
  async function invite(owner: TestUser, groupId: string, invitee: TestUser): Promise<void> {
    const args = await inviteArgs(owner, groupId, invitee.id);
    await rpcDecoded(authenticateAs(owner), "invite_member", args, decodeMutationAck);
  }

  const send = (user: TestUser, groupId: string, text: string) => sendFixtureMessage(user, { groupId, text });
  const page = (user: TestUser, groupId: string, limit: number, cursors: Omit<FixturePage, "limit"> = {}) =>
    readFixtureConversation(authenticateAs(user), groupId, { limit, ...cursors });
  const metadata = (user: TestUser, groupId: string) => readFixtureMetadata(authenticateAs(user), groupId);
  const bootstrap = (user: TestUser) => readFixtureBootstrap(authenticateAs(user));
  const directory = async (viewer: TestUser, subject: TestUser) =>
    actorRpcValue(
      await authenticateAs(viewer).rpc("get_account_keys", { p_user_ids: [subject.id] }),
      decodeDirectoryKeyRows,
    ).map(({ userId, generation }) => ({ userId, generation }));

  it("pages tied messages and structural events on independent cursors with exact completion flags", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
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
      const next = await page(bob, groupId, 2, { message: messageCursor });
      expect([next.events, next.eventCursor, next.eventsComplete]).toEqual([first.events, first.eventCursor, false]);
      expect(next.messagesComplete).toBe(next.messageCursor === null);
      messages.push(...next.messages);
      messageCursor = next.messageCursor;
    }
    expect(messages).toEqual(whole.messages);

    const events = [...first.events];
    let eventCursor = first.eventCursor;
    while (eventCursor !== null) {
      const next = await page(bob, groupId, 2, { event: eventCursor });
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
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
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

    const aliceClient: SupabaseClient = authenticateAs(alice);
    await rpcOk(aliceClient, "mark_read", { p_group_id: groupId, p_last_read_message_id: middle });
    await rpcOk(aliceClient, "mark_read", { p_group_id: groupId, p_last_read_message_id: bobIds[0]! });
    expect(await rpcErrorCode(aliceClient, "mark_read", { p_group_id: groupId, p_last_read_message_id: own.id })).toBe(
      "invalid_argument",
    );

    const read = await page(alice, groupId, 100);
    const newest = read.messages[0]!;
    expect(read.readWatermark).toEqual({ lastReadAt: newest.createdAt, lastReadMessageId: middle });

    const raw = record(
      await rpcOk(aliceClient, "get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
      "metadata",
    );
    expect(Object.keys(record(raw.lastMessage, "lastMessage"))).not.toContain("content");
    const aliceMeta = actorRpcValue({ data: raw, error: null }, decodeSealedGroupLedgerMetadata);
    expect(aliceMeta.lastMessage).toEqual(newest);
    expect(aliceMeta.unreadCount).toBe(1);
    expect((await openFixtureMessage(alice, newest)).content).toBe(texts.get(newest.id));

    const bobMeta = await metadata(bob, groupId);
    expect([bobMeta.lastMessage, bobMeta.unreadCount]).toEqual([newest, 1]);

    const sealedBoot = record(await rpcOk(aliceClient, "bootstrap_ledger", { p_chat_version: 1 }), "bootstrap");
    expect(record(sealedBoot.me, "me")).toMatchObject({ id: alice.id });
    for (const [fn, args] of [
      ["get_group_ledger_metadata", { p_group_id: groupId }],
      ["bootstrap_ledger", {}],
      ["get_ledger_conversation", { p_group_id: groupId, p_limit: 100 }],
    ] as const) {
      expect((await aliceClient.rpc(fn, args)).error?.code).toBe("PGRST202");
    }
    expect((await bootstrap(alice)).groups).toEqual([aliceMeta]);

    const invitedMeta = await metadata(carol, groupId);
    expect([invitedMeta.lastMessage, invitedMeta.unreadCount, invitedMeta.lastActivityAt]).toEqual([null, 0, null]);
    expect(invitedMeta.members.map(({ userId }) => userId).sort()).toEqual([alice.id, carol.id].sort());
    expect((await bootstrap(carol)).groups).toEqual([invitedMeta]);
    const firstPage = conversationArgs(groupId, { limit: 10 });
    expect(await expectRpcError(conversationRpc(authenticateAs(carol), firstPage))).toBe("not_a_member");
    expect(
      await rpcErrorCode(authenticateAs(carol), "mark_read", { p_group_id: groupId, p_last_read_message_id: middle }),
    ).toBe("not_a_member");

    expect(
      await rpcErrorCode(authenticateAs(dave), "get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
    ).toBe("not_a_member");
    expect(await expectRpcError(conversationRpc(authenticateAs(dave), firstPage))).toBe("not_a_member");
    expect((await bootstrap(dave)).groups).toEqual([]);

    const refused: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["bootstrap_ledger", { p_chat_version: 2 }],
      ["get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 2 }],
      ["get_ledger_conversation", { ...firstPage, p_chat_version: 2 }],
      ["get_ledger_conversation", { ...firstPage, p_message_before_id: middle }],
      ["get_ledger_conversation", conversationArgs(groupId, { limit: 101 })],
    ];
    for (const [fn, args] of refused) {
      expect(await rpcErrorCode(aliceClient, fn, args)).toBe("invalid_argument");
    }
    expect((await page(alice, groupId, 100)).readWatermark).toEqual(read.readWatermark);
  }, 180_000);

  it("filters blocked senders before the limit, keeps room cards and serves departed senders' historical keys", async () => {
    const [alice, bob, carol, dan, erin, frank] = await createTestUsers(6);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol, dan] });
    await invite(alice, groupId, erin);
    const historical = await send(dan, groupId, "antes de sair");
    const fromBob = [await send(bob, groupId, "bob um"), await send(bob, groupId, "bob dois")];
    const fromCarol: SealedChatRow[] = [];
    for (const text of ["carol um", "carol dois", "carol três"]) fromCarol.push(await send(carol, groupId, text));
    await rpcOk(authenticateAs(alice), "block_user", { p_user_id: carol.id });
    await rpcOk(authenticateAs(carol), "block_user", { p_user_id: dan.id });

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
      await authenticateAs(alice).rpc("announce_assignment_room", { p_room_id: room.roomId }),
      decodeAnnounceRoomResult,
    );

    const danKey = [{ userId: dan.id, generation: (await createE2eeActor(dan)).publicKey().generation }];
    expect(await directory(carol, dan)).toEqual(danKey);
    expect(await directory(erin, dan)).toEqual(danKey);
    expect(await directory(frank, dan)).toEqual([]);

    await rpcOk(authenticateAs(alice), "remove_member", { p_group_id: groupId, p_user_id: dan.id });
    expect(await directory(bob, dan)).toEqual(danKey);
    expect(await directory(alice, dan)).toEqual(danKey);
    expect(await directory(carol, dan)).toEqual([]);
    expect(await directory(erin, dan)).toEqual([]);
    expect(await directory(frank, dan)).toEqual([]);

    const bobAll = await page(bob, groupId, 100);
    expect(bobAll.messages.at(-1)).toEqual(historical);
    expect((await openFixtureMessage(bob, historical)).content).toBe("antes de sair");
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
