import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import {
  conversationArgs,
  conversationRpc,
  openFixtureMessage,
  readFixtureConversation,
  sendFixtureMessage,
  type FixturePage,
} from "@/test/chat-fixture";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const latest = Number.MAX_SAFE_INTEGER;

describe.skipIf(!isIntegrationTestReady)("ledger event positions", () => {
  it("records the exact fact seq on each encrypted financial event and nothing on replays", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const payment = {
      groupId,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      fromKind: "user" as const,
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    };
    const created = await owner.createExpense(meal);
    await expect(owner.createExpense(meal)).resolves.toMatchObject({
      ledgerVersion: created.ledgerVersion,
      eventId: null,
    });
    const acks: { ledgerVersion: number; eventId: number | null }[] = [
      created,
      await peer.editExpense({
        ...meal,
        expectedVersionNo: created.versionNo,
        header: { ...meal.header, title: "Almoço e café" },
      }),
      await peer.recordSettlement(payment),
    ];
    await expect(peer.recordSettlement(payment)).resolves.toMatchObject({
      ledgerVersion: acks[2].ledgerVersion,
      eventId: null,
    });
    acks.push(await owner.voidSettlement(payment), await peer.deleteExpense(meal), await owner.restoreExpense(meal));

    const { rows } = await withPg((db) =>
      db.query<{ id: string; ledger_seq: string | null }>(
        "SELECT id::text, ledger_seq::text FROM public.group_events WHERE group_id = $1 ORDER BY id",
        [groupId],
      ),
    );
    expect(
      rows
        .filter(({ ledger_seq }) => ledger_seq !== null)
        .map(({ id, ledger_seq }) => [Number(id), Number(ledger_seq)]),
    ).toEqual(acks.map(({ eventId, ledgerVersion }) => [eventId, ledgerVersion]));
  });
});

describe.skipIf(!isIntegrationTestReady)("ledger event reads", () => {
  it("serves accepted activity with encrypted fact ids and positions instead of titles", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const created = await owner.createExpense(meal);
    const edited = await peer.editExpense({
      ...meal,
      expectedVersionNo: created.versionNo,
      header: { ...meal.header, title: "Almoço e café" },
    });
    const settlementId = crypto.randomUUID();
    const settled = await peer.recordSettlement({
      groupId,
      settlementId,
      operationId: crypto.randomUUID(),
      fromKind: "user",
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    });

    const activity = actorRpcValue(
      await peer.client.rpc("get_ledger_activity", { p_before_id: latest }),
      decodeLedgerEvents,
    );
    expect(activity).toMatchObject([
      {
        id: settled.eventId,
        kind: "settlement_recorded",
        expenseId: null,
        settlementId,
        ledgerPosition: { seq: settled.ledgerVersion, versionNo: null },
        payload: {},
        actor: { id: bruno.id },
      },
      {
        id: edited.eventId,
        kind: "expense_edited",
        expenseId: meal.expenseId,
        settlementId: null,
        ledgerPosition: { seq: edited.ledgerVersion, versionNo: 2 },
        payload: {},
      },
      {
        id: created.eventId,
        kind: "expense_created",
        expenseId: meal.expenseId,
        settlementId: null,
        ledgerPosition: { seq: created.ledgerVersion, versionNo: 1 },
        payload: {},
      },
      { kind: "member_joined", expenseId: null, settlementId: null, ledgerPosition: null, payload: {} },
      {
        kind: "member_invited",
        expenseId: null,
        settlementId: null,
        ledgerPosition: null,
        payload: { userIds: expect.arrayContaining([bruno.id, carla.id]) },
      },
    ]);
    expect(activity.slice(0, 3).map(({ payload }) => payload)).toEqual([{}, {}, {}]);
    const page = actorRpcValue(
      await peer.client.rpc("get_ledger_activity", { p_before_id: activity[1].id, p_limit: 1 }),
      decodeLedgerEvents,
    );
    expect(page.map(({ id }) => id)).toEqual([created.eventId]);

    const invited = await createE2eeActor(carla);
    expect(
      actorRpcValue(await invited.client.rpc("get_ledger_activity", { p_before_id: latest }), decodeLedgerEvents),
    ).toEqual([]);
    expect(await expectRpcError(anonClient().rpc("get_ledger_activity", { p_before_id: latest }))).toMatch(
      /permission denied/i,
    );
  });

  it("pages the conversation with encrypted refs, room summaries and the read watermark", async () => {
    const [ana, bruno, diego] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    await createE2eeActor(bruno);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const created = await owner.createExpense(meal);
    const sent = await sendFixtureMessage(bruno, { groupId, text: "Valeu" });
    await withPg((db) =>
      db.query(
        `INSERT INTO public.group_events (group_id, actor_id, kind, payload)
       VALUES ($1, $2, 'assignment_room_opened', jsonb_build_object('roomId', gen_random_uuid()))`,
        [groupId, ana.id],
      ),
    );

    const read = (page?: FixturePage) => readFixtureConversation(owner.client, groupId, page);
    const head = await read({ limit: 2 });
    expect(head.events.map(({ kind }) => kind)).toEqual(["assignment_room_opened", "expense_created"]);
    expect(head.events[0]).toMatchObject({ assignmentRoom: null, assignmentRoomAccess: "none", ledgerPosition: null });
    expect(head.events[1]).toEqual(expect.not.objectContaining({ assignmentRoom: expect.anything() }));
    expect(head.events[1]).toMatchObject({
      expenseId: meal.expenseId,
      ledgerPosition: { seq: created.ledgerVersion, versionNo: 1 },
    });
    expect(head).toMatchObject({
      messages: [{ id: sent.id }],
      messagesComplete: true,
      eventsComplete: false,
      readWatermark: null,
    });
    expect(await openFixtureMessage(ana, head.messages[0])).toMatchObject({ content: "Valeu" });
    const cursor = head.eventCursor;
    if (cursor === null) throw new Error("expected an older event page");
    const older = await read({ event: cursor, limit: 2 });
    expect(older.events.map(({ kind }) => kind)).toEqual(["member_joined", "member_invited"]);
    expect(older.eventsComplete).toBe(true);
    const ownerActivity = actorRpcValue(
      await owner.client.rpc("get_ledger_activity", { p_before_id: latest }),
      decodeLedgerEvents,
    );
    expect(ownerActivity.map(({ kind }) => kind)).not.toContain("assignment_room_opened");

    const marked = await owner.client.rpc("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: head.messages[0].id,
    });
    expect(marked.error).toBeNull();
    expect((await read({})).readWatermark?.lastReadMessageId).toBe(head.messages[0].id);

    for (const args of [{ p_event_before_id: Number(cursor.id) }, { p_limit: 0 }, { p_limit: 101 }]) {
      expect(await expectRpcError(conversationRpc(owner.client, { ...conversationArgs(groupId), ...args }))).toBe(
        "invalid_argument",
      );
    }
    const outsider = await createE2eeActor(diego);
    expect(await expectRpcError(conversationRpc(outsider.client, conversationArgs(groupId)))).toBe("not_a_member");
    expect(await expectRpcError(conversationRpc(anonClient(), conversationArgs(groupId)))).toMatch(
      /permission denied/i,
    );
  });
});
