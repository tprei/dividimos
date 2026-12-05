import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { PageCursor } from "@/types/ledger";
import { decodeLedgerEvents } from "@/lib/ledger/decode";
import type { SealedChatRow } from "@/lib/ledger/decode-chat";
import {
  conversationArgs,
  conversationRpc,
  openFixtureMessage,
  readFixtureConversation,
  sealFixtureMessage,
  sendFixtureMessage,
  sendSealedFixture,
} from "@/test/chat-fixture";
import { createKeyedGroup, lunchExpense, payment } from "@/test/e2ee-actor-fixtures";
import {
  createTestUsers,
  authenticateAs,
  expectRpcError,
  withPg,
  resetRateLimit,
  createE2eeActor,
  createGroupArgs,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";

type RpcResult<T> = {
  data: T | null;
  error: { message: string; code?: string } | null;
};

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<RpcResult<T>> {
  return (await client.rpc(fn, args)) as RpcResult<T>;
}

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await rpc<T>(client, fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  if (data === null || data === undefined) {
    throw new Error(`${fn} returned no data`);
  }
  return data;
}

const PUBLIC_TABLES = [
  "users",
  "groups",
  "group_members",
  "group_invite_links",
  "ledger_expenses",
  "ledger_expense_versions",
  "ledger_settlements", // Includes the signed void fields.
  "ledger_guests",
  "ledger_membership_facts",
  "group_events",
  "chat_messages",
  "conversation_reads",
  "push_subscriptions",
  "rate_limit_counters",
  "vendor_charges",
] as const;

describe.skipIf(!isIntegrationTestReady)("ledger read RPCs — integration", () => {
  let userA!: TestUser;
  let userB!: TestUser;
  let userX!: TestUser;
  let g1!: string;
  let g2!: string;
  let msgA!: SealedChatRow;
  let msgB!: SealedChatRow;

  const MSG_A = "primeira mensagem do A";
  const MSG_B = "primeira mensagem do B";

  beforeAll(async () => {
    [userA, userB, userX] = await createTestUsers(3);

    g1 = await createKeyedGroup({ owner: userA, accepted: [userB], name: "Leitura G1" });

    msgA = await sendFixtureMessage(userA, { groupId: g1, text: MSG_A });
    msgB = await sendFixtureMessage(userB, { groupId: g1, text: MSG_B });

    // G2 ends up A-only, but carries one event (member_invited from creation)
    // so get_ledger_activity can be checked across both of A's groups.
    const g2Ack = await rpcOk<{ groupId: string }>(
      authenticateAs(userA),
      "create_group",
      await createGroupArgs(userA, "Leitura G2", [userB.id]),
    );
    g2 = g2Ack.groupId;
    await rpcOk<unknown>(authenticateAs(userB), "decline_invitation", {
      p_group_id: g2,
    });
  });

  it("get_ledger_conversation returns a newest-first envelope with the exact keys", async () => {
    const keyed = await createKeyedGroup({ owner: userA, accepted: [userB] });
    const expense = lunchExpense(keyed, [userA.id, userB.id]);
    await (await createE2eeActor(userA)).createExpense(expense);
    await sendFixtureMessage(userA, { groupId: keyed, text: MSG_A });
    await sendFixtureMessage(userB, { groupId: keyed, text: MSG_B });
    const conv = await readFixtureConversation(authenticateAs(userB), keyed, { limit: 50 });
    expect(Object.keys(conv).sort()).toEqual(
      [
        "eventCursor",
        "events",
        "eventsComplete",
        "messageCursor",
        "messages",
        "messagesComplete",
        "readWatermark",
      ].sort(),
    );
    const opened = await Promise.all(
      conv.messages.map((message) => openFixtureMessage(userB, message)),
    );
    expect(opened.map((message) => message.content)).toEqual([MSG_B, MSG_A]);
    expect(conv.messagesComplete).toBe(true);
    expect(conv.messageCursor).toBeNull();
    expect(conv.events.map((event) => event.kind)).toEqual([
      "expense_created",
      "member_joined",
      "member_invited",
    ]);
    const expenseCreated = conv.events[0]!;
    expect(expenseCreated.expenseId).toBe(expense.expenseId);
    expect(expenseCreated.payload).toEqual({});
    expect(expenseCreated.ledgerPosition?.versionNo).toBe(1);
  });

  it("get_ledger_conversation applies a strict (created_at, id) message boundary", async () => {
    const page = await readFixtureConversation(authenticateAs(userB), g1, {
      limit: 50,
      message: msgA,
    });
    // msgA is the oldest message, and the boundary is strict.
    expect(page.messages).toHaveLength(0);
    expect(page.messagesComplete).toBe(true);
  });

  it("get_ledger_conversation rejects outsiders, half cursors and out-of-range limits", async () => {
    expect(
      await expectRpcError(
        conversationRpc(authenticateAs(userX), conversationArgs(g1)),
      ),
    ).toBe("not_a_member");

    for (const args of [
      { ...conversationArgs(g1), p_message_before_created_at: msgA.createdAt },
      { ...conversationArgs(g1), p_message_before_id: msgA.id },
      { ...conversationArgs(g1), p_event_before_created_at: msgA.createdAt },
      { ...conversationArgs(g1), p_event_before_id: 1 },
    ]) {
      expect(
        await expectRpcError(conversationRpc(authenticateAs(userB), args)),
      ).toBe("invalid_argument");
    }

    for (const limit of [0, 101]) {
      expect(
        await expectRpcError(
          conversationRpc(authenticateAs(userB), conversationArgs(g1, { limit })),
        ),
      ).toBe("invalid_argument");
    }
  });

  it("get_ledger_conversation echoes the caller's own read watermark", async () => {
    const conversationOf = (user: TestUser) =>
      readFixtureConversation(authenticateAs(user), g1, { limit: 50 });
    const withoutReceipt = await conversationOf(userB);
    expect(withoutReceipt.readWatermark).toBeNull();

    const { error } = await rpc(authenticateAs(userB), "mark_read", {
      p_group_id: g1,
      p_last_read_message_id: msgA.id,
    });
    expect(error).toBeNull();

    const afterReceipt = await conversationOf(userB);
    expect(afterReceipt.readWatermark?.lastReadMessageId).toBe(msgA.id);

    // The watermark is per caller: A's receipt must not leak into B's envelope.
    const forA = await conversationOf(userA);
    expect(forA.readWatermark?.lastReadMessageId).not.toBe(msgA.id);
  });

  it("get_ledger_activity merges events from both groups with ids strictly descending", async () => {
    const events = await rpcDecoded(
      authenticateAs(userA),
      "get_ledger_activity",
      { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 50 },
      decodeLedgerEvents,
    );
    expect(events.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < events.length; i++) {
      expect(events[i - 1]!.id).toBeGreaterThan(events[i]!.id);
    }
    const hasG1 = events.some((e) => e.groupId === g1);
    const hasG2 = events.some((e) => e.groupId === g2);
    expect(hasG1).toBe(true);
    expect(hasG2).toBe(true);
  });

  it("send_message is idempotent on client id", async () => {
    const sealed = await sealFixtureMessage(userA, { groupId: g1, text: "mensagem repetida" });
    const first = await sendSealedFixture(userA, sealed);
    const second = await sendSealedFixture(userA, sealed);
    expect(second.id).toBe(first.id);

    const conv = await readFixtureConversation(authenticateAs(userA), g1, { limit: 50 });
    // 2 fixture messages + 1 idempotent message = 3 messages total
    expect(conv.messages).toHaveLength(3);
  });

  it("send_message rejects a ciphertext below the 62-byte floor with invalid_argument", async () => {
    const sealed = await sealFixtureMessage(userA, { groupId: g1, text: "mensagem" });
    const code = await expectRpcError(
      authenticateAs(userA).rpc("send_message", { ...sealed.args, p_ct: `\\x${"00".repeat(61)}` }),
    );
    expect(code).toBe("invalid_argument");
  });

  it.each(PUBLIC_TABLES)(
    "denies authenticated SELECT on table %s with code 42501",
    async (table) => {
      const { error } = await authenticateAs(userA).from(table).select("*").limit(1);
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    },
  );

  it("denies anon SELECT on users and groups with code 42501", async () => {
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    for (const table of ["users", "groups"] as const) {
      const { error } = await anon.from(table).select("*").limit(1);
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    }
  });

  it("pages every message exactly once when many share a created_at", async () => {
    // A dedicated group keeps the shared-timestamp rows away from the other
    // tests' fixtures.
    const pagingGroup = await createKeyedGroup({ owner: userA, accepted: [userB], name: "Paginação" });
    const total = 55;
    const sent: string[] = [];
    for (let i = 0; i < total; i++) {
      if (i % 25 === 0) {
        await resetRateLimit("chat_messages", `${userB.id}:${pagingGroup}`);
      }
      const row = await sendFixtureMessage(userB, { groupId: pagingGroup, text: `mensagem ${i}` });
      sent.push(row.id);
    }

    // Collapse most of them onto one instant so the id tiebreak is what makes
    // the cursor walk deterministic.
    await withPg((pg) =>
      pg.query(
        "update chat_messages set created_at = (select min(created_at) from chat_messages where group_id = $1) where group_id = $1 and id <> $2",
        [pagingGroup, sent[sent.length - 1]],
      ),
    );

    const seen: string[] = [];
    let cursor: PageCursor | null = null;
    let complete = false;
    let pages = 0;

    while (!complete) {
      const conv = await readFixtureConversation(authenticateAs(userA), pagingGroup, {
        limit: 10,
        message: cursor,
      });
      seen.push(...conv.messages.map((m) => m.id));
      cursor = conv.messageCursor;
      complete = conv.messagesComplete;
      pages += 1;
      if (pages > 20) throw new Error("cursor walk failed to terminate");
    }

    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    expect([...seen].sort()).toEqual([...sent].sort());
    // 55 rows at 10 per page: completion flips only on the final page.
    expect(pages).toBe(6);
  });

  it("walks every event exactly once when several share a created_at", async () => {
    // A keyed group keeps the shared-timestamp events away from the other
    // tests' fixtures, and every write goes through the signed ledger path.
    const eventGroup = await createKeyedGroup({ owner: userA, accepted: [userB], name: "Eventos" });
    const actorA = await createE2eeActor(userA);
    const actorB = await createE2eeActor(userB);
    await actorA.createExpense(lunchExpense(eventGroup, [userA.id, userB.id]));
    await actorA.createExpense(lunchExpense(eventGroup, [userA.id, userB.id]));
    // B owes A for the first expense, so B can settle part of the debt.
    await actorB.recordSettlement(
      payment({ groupId: eventGroup, fromId: userB.id, toUserId: userA.id, amountCents: 800 }),
    );
    const thirdExpense = lunchExpense(eventGroup, [userA.id, userB.id]);
    await actorA.createExpense(thirdExpense);
    await actorA.editExpense({
      expenseId: thirdExpense.expenseId,
      groupId: eventGroup,
      expectedVersionNo: 1,
      header: { ...thirdExpense.header, title: "Evento 3 editado" },
      payload: thirdExpense.payload,
    });

    // Messages ride along in the same walk: their cursor pairing must stay
    // intact while the event cursor advances through its own ties.
    for (let i = 0; i < 5; i++) {
      await sendFixtureMessage(userB, { groupId: eventGroup, text: `evento mensagem ${i}` });
    }

    // Collapse every event except the newest onto one instant so the
    // (created_at, id) tiebreak decides the page boundaries.
    await withPg((pg) =>
      pg.query(
        "update group_events set created_at = (select min(created_at) from group_events where group_id = $1) where group_id = $1 and id <> (select max(id) from group_events where group_id = $1)",
        [eventGroup],
      ),
    );

    // The viewer's full read is the oracle for both streams' order.
    const full = await readFixtureConversation(authenticateAs(userA), eventGroup, { limit: 100 });
    const expectedEvents = full.events.map((event) => String(event.id));
    const expectedMessages = full.messages.map((message) => message.id);
    expect(expectedEvents).toHaveLength(7);
    expect(expectedMessages).toHaveLength(5);
    expect(full.events.map((event) => event.kind)).toEqual([
      "expense_edited",
      "expense_created",
      "settlement_recorded",
      "expense_created",
      "expense_created",
      "member_joined",
      "member_invited",
    ]);
    const fullOpened = await Promise.all(
      full.messages.map((message) => openFixtureMessage(userA, message)),
    );
    expect(fullOpened.map((message) => message.content)).toEqual([
      "evento mensagem 4",
      "evento mensagem 3",
      "evento mensagem 2",
      "evento mensagem 1",
      "evento mensagem 0",
    ]);

    const seenEvents: string[] = [];
    const seenMessages: string[] = [];
    let eventCursor: PageCursor | null = null;
    let messageCursor: PageCursor | null = null;
    let eventsComplete = false;
    let messagesComplete = false;
    let pages = 0;

    while (!eventsComplete || !messagesComplete) {
      const conv = await readFixtureConversation(authenticateAs(userA), eventGroup, {
        limit: 2,
        message: messagesComplete ? null : messageCursor,
        event: eventsComplete ? null : eventCursor,
      });
      // A completed stream answers with its first page again (its cursor is
      // null), so its rows are frozen once its complete flag flips.
      if (!messagesComplete) {
        seenMessages.push(...conv.messages.map((message) => message.id));
        messageCursor = conv.messageCursor;
        messagesComplete = conv.messagesComplete;
      }
      if (!eventsComplete) {
        seenEvents.push(...conv.events.map((event) => String(event.id)));
        eventCursor = conv.eventCursor;
        eventsComplete = conv.eventsComplete;
      }
      pages += 1;
      if (pages > 20) throw new Error("cursor walk failed to terminate");
    }

    expect(eventsComplete).toBe(true);
    expect(messagesComplete).toBe(true);
    expect(eventCursor).toBeNull();
    expect(messageCursor).toBeNull();
    expect(seenEvents).toEqual(expectedEvents);
    expect(new Set(seenEvents).size).toBe(expectedEvents.length);
    expect(seenMessages).toEqual(expectedMessages);
    expect(new Set(seenMessages).size).toBe(expectedMessages.length);
    // Seven events at two per page: four pages; the five messages finish in
    // three and the walk keeps going for the events alone.
    expect(pages).toBe(4);

    // p_before_id is required, so the first page starts above the newest known id.
    const expectedActivity = await rpcDecoded(
      authenticateAs(userA),
      "get_ledger_activity",
      { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 200 },
      decodeLedgerEvents,
    );
    const walked: { id: number; groupId: string }[] = [];
    let beforeId = Number.MAX_SAFE_INTEGER;
    for (;;) {
      const page = await rpcDecoded(
        authenticateAs(userA),
        "get_ledger_activity",
        { p_before_id: beforeId, p_limit: 2 },
        decodeLedgerEvents,
      );
      if (page.length === 0) break;
      for (const event of page) {
        expect(walked.some((seen) => seen.id === event.id)).toBe(false);
        walked.push({ id: event.id, groupId: event.groupId });
      }
      if (page.length < 2) break;
      beforeId = page[page.length - 1]!.id;
    }
    // The oracle is capped at the newest 200 events, so compare prefix-for-prefix.
    expect(walked.slice(0, expectedActivity.length).map((event) => event.id)).toEqual(
      expectedActivity.map((event) => event.id),
    );
    expect(walked.filter((event) => event.groupId === eventGroup)).toHaveLength(7);
  });
  it("validates incoming read watermarks and preserves tuple order", async () => {
    expect(
      await expectRpcError(
        authenticateAs(userX).rpc("mark_read", {
          p_group_id: g1,
          p_last_read_message_id: msgB.id,
        }),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("mark_read", {
          p_group_id: g2,
          p_last_read_message_id: msgB.id,
        }),
      ),
    ).toBe("invalid_argument");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("mark_read", {
          p_group_id: g1,
          p_last_read_message_id: msgA.id,
        }),
      ),
    ).toBe("invalid_argument");

    const older = await sendFixtureMessage(userB, { groupId: g1, text: "watermark older" });
    const newer = await sendFixtureMessage(userB, { groupId: g1, text: "watermark newer" });

    const mark = async (messageId: string) => {
      const { error } = await rpc(authenticateAs(userA), "mark_read", {
        p_group_id: g1,
        p_last_read_message_id: messageId,
      });
      expect(error).toBeNull();
    };

    await mark(newer.id);
    await mark(older.id);
    const receiptAfterOlder = await readFixtureConversation(authenticateAs(userA), g1, { limit: 50 });
    expect(receiptAfterOlder.readWatermark?.lastReadMessageId).toBe(newer.id);

    const equalOne = await sendFixtureMessage(userB, { groupId: g1, text: "same timestamp one" });
    const equalTwo = await sendFixtureMessage(userB, { groupId: g1, text: "same timestamp two" });
    // The pair must share a timestamp strictly ahead of the existing receipt
    // watermark: only then does the first mark advance and the second one
    // exercise the equal-timestamp UUID tie-break instead of being rejected
    // as a regression.
    const sharedTimestamp = await withPg(async (pg) => {
      const result = await pg.query<{ shared: string }>(
        "select (now() + interval '1 hour')::text as shared",
      );
      return result.rows[0]!.shared;
    });
    await withPg((pg) =>
      pg.query(
        "update chat_messages set created_at = $1 where id = any($2::uuid[])",
        [sharedTimestamp, [equalOne.id, equalTwo.id]],
      ),
    );

    const [highId, lowId] =
      equalOne.id > equalTwo.id ? [equalOne.id, equalTwo.id] : [equalTwo.id, equalOne.id];
    await mark(highId);
    await mark(lowId);
    const receiptAfterEqualTimestamp = await readFixtureConversation(authenticateAs(userA), g1, { limit: 50 });
    expect(receiptAfterEqualTimestamp.readWatermark?.lastReadMessageId).toBe(highId);

    const concurrent = await Promise.all([
      sendFixtureMessage(userA, { groupId: g1, text: "concurrent A" }),
      sendFixtureMessage(userB, { groupId: g1, text: "concurrent B" }),
    ]);
    const afterConcurrent = await readFixtureConversation(authenticateAs(userA), g1, { limit: 100 });
    const storedConcurrent = afterConcurrent.messages.filter((message) =>
      concurrent.some((sent) => sent.id === message.id),
    );
    expect(storedConcurrent).toHaveLength(2);
    expect(storedConcurrent[0]?.createdAt).not.toBe(storedConcurrent[1]?.createdAt);
  });
});
