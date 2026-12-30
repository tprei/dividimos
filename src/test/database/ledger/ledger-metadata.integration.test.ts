import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { openFixtureMessage, readFixtureBootstrap, readFixtureMetadata, sendFixtureMessage } from "@/test/chat-fixture";
import {
  decodeExpenseHistory,
  decodeGroupExpenseContents,
  decodeLedgerExpenseContext,
  decodeLedgerSettlementGroup,
  decodeMyExpenseContents,
} from "@/ledger/infrastructure/ledger-wire";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const clientOf = async (user: TestUser) => (await createE2eeActor(user)).client;

async function metadataOf(user: TestUser, groupId: string) {
  return readFixtureMetadata(await clientOf(user), groupId);
}

async function say(user: TestUser, groupId: string, content: string): Promise<void> {
  await sendFixtureMessage(user, { groupId, text: content });
}

describe.skipIf(!isIntegrationTestReady)("ledger metadata", () => {
  it("serves accepted members metadata without money and redacts it for an invitee", async () => {
    const [ana, bruno, carla, diego] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const ack = await (await createE2eeActor(ana)).createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    await say(bruno, groupId, "Paguei o almoço");

    const accepted = await metadataOf(ana, groupId);
    expect(accepted).toMatchObject({
      group: { id: groupId, kind: "group" },
      dmCounterparty: null,
      lastEventId: ack.eventId,
      unreadCount: 1,
      lastMessage: { senderId: bruno.id },
      archivedAt: null,
      formerMembers: [],
      profile: { epoch: 1, revision: 1, ct: expect.any(String) },
    });
    expect((await openFixtureMessage(ana, accepted.lastMessage!)).content).toBe("Paguei o almoço");
    expect(accepted.group.ledgerVersion).toBe(ack.ledgerVersion);
    expect(accepted.financialHistorySharedAt).not.toBeNull();
    expect(new Map(accepted.members.map(({ userId, status }) => [userId, status]))).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
        [carla.id, "invited"],
      ]),
    );
    const {
      rows: [opened],
    } = await withPg((db) =>
      db.query<{ id: string }>(
        `INSERT INTO public.group_events (group_id, actor_id, kind, payload)
       VALUES ($1, $2, 'assignment_room_opened', jsonb_build_object('roomId', gen_random_uuid())) RETURNING id::text`,
        [groupId, ana.id],
      ),
    );
    expect(await metadataOf(ana, groupId)).toMatchObject({
      lastEventId: Number(opened.id),
      lastActivityAt: accepted.lastActivityAt,
    });

    const invited = await metadataOf(carla, groupId);
    expect(invited).toMatchObject({
      group: { id: groupId, ledgerVersion: 0 },
      lastEventId: 0,
      unreadCount: 0,
      lastMessage: null,
      lastActivityAt: null,
      archivedAt: null,
      financialHistorySharedAt: null,
      formerMembers: [],
      profile: accepted.profile,
    });
    expect(invited.members.map(({ userId }) => userId).sort()).toEqual([ana.id, carla.id].sort());

    const outsider = await clientOf(diego);
    expect(
      await expectRpcError(outsider.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 })),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        outsider.rpc("get_group_ledger_metadata", { p_group_id: crypto.randomUUID(), p_chat_version: 1 }),
      ),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(anonClient().rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 })),
    ).toMatch(/permission denied/i);
  });

  it("orders the caller's portfolio by activity and keeps invitations redacted", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const quiet = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const dm = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, carla.id), decodeMutationAck);
    const busy = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    await say(bruno, busy, "Bora marcar?");
    const pending = await createKeyedGroup({ owner: carla, accepted: [], invited: [ana] });

    const portfolio = await readFixtureBootstrap(owner.client);
    expect(portfolio.me.id).toBe(ana.id);
    expect(portfolio.groups.map(({ group }) => group.id)).toEqual([busy, dm.groupId, quiet, pending]);
    expect(portfolio.groups[1]).toMatchObject({
      group: { kind: "dm" },
      dmCounterparty: { id: carla.id },
      profile: null,
    });
    expect(portfolio.groups[3]).toMatchObject({ group: { ledgerVersion: 0 }, lastActivityAt: null, lastEventId: 0 });

    const invitedDm = await metadataOf(carla, dm.groupId);
    expect(invitedDm.dmCounterparty?.id).toBe(ana.id);
    expect(invitedDm.members.map(({ userId }) => userId).sort()).toEqual([ana.id, carla.id].sort());
    expect(await expectRpcError(anonClient().rpc("bootstrap_ledger", { p_chat_version: 1 }))).toMatch(
      /permission denied/i,
    );
  });

  it("lists departed members as former profiles and hides blocked senders from chat metadata", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    await say(bruno, groupId, "Valeu, gente");
    const { error } = await (await clientOf(bruno)).rpc("leave_group", { p_group_id: groupId });
    expect(error).toBeNull();
    await (await createE2eeActor(ana)).rotate(groupId);
    await say(carla, groupId, "Oi");
    const blocked = await (await clientOf(ana)).rpc("block_user", { p_user_id: carla.id });
    expect(blocked.error).toBeNull();

    const meta = await metadataOf(ana, groupId);
    expect(meta.formerMembers.map(({ id }) => id)).toEqual([bruno.id]);
    expect(meta.members.map(({ userId }) => userId).sort()).toEqual([ana.id, carla.id].sort());
    expect(meta).toMatchObject({ unreadCount: 1, lastMessage: { senderId: bruno.id } });
    expect((await openFixtureMessage(ana, meta.lastMessage!)).content).toBe("Valeu, gente");
    const hidden = (await metadataOf(carla, groupId)).lastMessage;
    expect(hidden?.senderId).toBe(carla.id);
    expect(Date.parse(meta.lastActivityAt ?? "")).toBeLessThan(Date.parse(hidden?.createdAt ?? ""));
  });
});

describe.skipIf(!isIntegrationTestReady)("ledger locators and content versions", () => {
  it("locates encrypted expenses and settlements for accepted members only", async () => {
    const [ana, bruno, carla, diego] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const expense = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(expense);
    const settlementId = crypto.randomUUID();
    await peer.recordSettlement({
      groupId,
      settlementId,
      operationId: crypto.randomUUID(),
      fromKind: "user",
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    });
    await peer.deleteExpense(expense);
    const guestId = crypto.randomUUID();
    const guestExpense = lunchExpenseWithGuest({ groupId, guestId, payerId: ana.id });
    const { versionNo } = await owner.createExpense(guestExpense);
    const claim = await prepareActorClaim(owner, {
      groupId,
      guestId,
      versionNo,
      epoch: 1,
      preview: { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 },
    });
    await claim.send();
    await claim.send();

    const room = await prepareActorKeyedRoom(owner, {
      groupTarget: { kind: "existing", groupId },
      header: {
        title: "Almoço",
        occurredOn: "2026-11-27",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Prato",
          quantityMilliunits: 1_000,
          unitPriceCents: 2_500,
          totalPriceCents: 2_500,
          splitMode: "per_unit",
        },
      ],
      participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
    });
    await room.send();
    await withPg((db) =>
      db.query("update public.assignment_rooms set ledger_expense_id = $1 where id = $2", [
        guestExpense.expenseId,
        room.roomId,
      ]),
    );

    for (const actor of [owner, peer]) {
      expect(
        actorRpcValue(
          await actor.client.rpc("get_ledger_expense_context", { p_expense_id: expense.expenseId }),
          decodeLedgerExpenseContext,
        ),
      ).toEqual({ groupId, assignmentRoom: null, claimLinks: [] });
      expect(
        actorRpcValue(
          await actor.client.rpc("get_ledger_expense_context", { p_expense_id: guestExpense.expenseId }),
          decodeLedgerExpenseContext,
        ),
      ).toEqual({
        groupId,
        assignmentRoom: { id: room.roomId, hostUserId: ana.id },
        claimLinks: [{ guestId, generation: 2 }],
      });
      expect(
        actorRpcValue(
          await actor.client.rpc("get_ledger_settlement_group", { p_settlement_id: settlementId }),
          decodeLedgerSettlementGroup,
        ),
      ).toEqual({ groupId });
    }
    const unknown = crypto.randomUUID();
    for (const client of [await clientOf(carla), await clientOf(diego), owner.client]) {
      const expenseId = client === owner.client ? unknown : expense.expenseId;
      if (client !== owner.client) {
        expect(
          await expectRpcError(client.rpc("get_ledger_expense_context", { p_expense_id: guestExpense.expenseId })),
        ).toBe("not_a_member");
      }
      const id = client === owner.client ? unknown : settlementId;
      expect(await expectRpcError(client.rpc("get_ledger_expense_context", { p_expense_id: expenseId }))).toBe(
        "not_a_member",
      );
      expect(await expectRpcError(client.rpc("get_ledger_settlement_group", { p_settlement_id: id }))).toBe(
        "not_a_member",
      );
    }
    expect(
      await expectRpcError(anonClient().rpc("get_ledger_expense_context", { p_expense_id: expense.expenseId })),
    ).toMatch(/permission denied/i);
    expect(
      await expectRpcError(anonClient().rpc("get_ledger_settlement_group", { p_settlement_id: settlementId })),
    ).toMatch(/permission denied/i);
  });

  it("returns exactly the requested content versions, not only the stored head", async () => {
    const [ana, bruno, carla, diego] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const otherGroup = await createKeyedGroup({ owner: ana, accepted: [diego] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(meal);
    const edited = await peer.editExpense({
      ...meal,
      expectedVersionNo: 1,
      header: { ...meal.header, title: "Almoço e café" },
    });
    const deleted = await owner.deleteExpense(meal);
    const coffee = lunchExpense(groupId, [ana.id, bruno.id]);
    await peer.createExpense(coffee);
    const foreign = lunchExpense(otherGroup, [ana.id, diego.id]);
    await owner.createExpense(foreign);

    const requested = [
      { expenseId: meal.expenseId, versionNo: edited.versionNo },
      { expenseId: coffee.expenseId, versionNo: 1 },
      { expenseId: meal.expenseId, versionNo: 1 },
    ];
    const rows = actorRpcValue(
      await peer.client.rpc("get_expense_content_versions", {
        p_group_id: groupId,
        p_versions: requested,
      }),
      decodeGroupExpenseContents,
    );
    expect(rows.map(({ expenseId, versionNo, epoch }) => ({ expenseId, versionNo, epoch }))).toEqual(
      requested.map((tuple) => ({ ...tuple, epoch: 1 })),
    );
    const history = actorRpcValue(
      await peer.client.rpc("get_expense_history", { p_expense_id: meal.expenseId }),
      decodeExpenseHistory,
    );
    expect(rows[0].contentCt).toEqual(history.find(({ versionNo }) => versionNo === edited.versionNo)?.contentCt);
    expect(rows[2].contentCt).toEqual(history.find(({ versionNo }) => versionNo === 1)?.contentCt);
    expect(
      actorRpcValue(
        await peer.client.rpc("get_expense_content_versions", {
          p_group_id: groupId,
          p_versions: [],
        }),
        decodeGroupExpenseContents,
      ),
    ).toEqual([]);

    const tuple = { expenseId: meal.expenseId, versionNo: 1 };
    const invalid = [
      null,
      {},
      [tuple, tuple],
      [{ ...tuple, groupId }],
      [{ expenseId: meal.expenseId }],
      [{ ...tuple, versionNo: "1" }],
      [{ ...tuple, versionNo: 1.5 }],
      [{ ...tuple, versionNo: 0 }],
      [{ ...tuple, expenseId: meal.expenseId.toUpperCase() }],
      [{ ...tuple, versionNo: 2147483648 }],
      Array.from({ length: 51 }, (_, index) => ({ ...tuple, versionNo: index + 1 })),
    ];
    for (const versions of invalid) {
      expect(
        await expectRpcError(
          owner.client.rpc("get_expense_content_versions", {
            p_group_id: groupId,
            p_versions: versions,
          }),
        ),
      ).toBe("invalid_argument");
    }
    const outOfScope = [
      [{ expenseId: foreign.expenseId, versionNo: 1 }],
      [{ ...tuple, versionNo: deleted.versionNo + 1 }],
      [tuple, { expenseId: crypto.randomUUID(), versionNo: 1 }],
    ];
    for (const versions of outOfScope) {
      expect(
        await expectRpcError(
          owner.client.rpc("get_expense_content_versions", {
            p_group_id: groupId,
            p_versions: versions,
          }),
        ),
      ).toBe("not_a_member");
    }
    for (const client of [await clientOf(carla), await clientOf(diego)]) {
      expect(
        await expectRpcError(client.rpc("get_expense_content_versions", { p_group_id: groupId, p_versions: [tuple] })),
      ).toBe("not_a_member");
    }
    expect(
      await expectRpcError(
        anonClient().rpc("get_expense_content_versions", {
          p_group_id: groupId,
          p_versions: [tuple],
        }),
      ),
    ).toMatch(/permission denied/i);
  });

  it("keeps the head content pages as exact bounded ciphertext reads", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(meal);
    const edited = await peer.editExpense({
      ...meal,
      expectedVersionNo: 1,
      header: { ...meal.header, title: "Jantar" },
    });

    const page = actorRpcValue(
      await peer.client.rpc("get_expense_contents", { p_group_id: groupId }),
      decodeGroupExpenseContents,
    );
    expect(page.map(({ expenseId, versionNo }) => ({ expenseId, versionNo }))).toEqual([
      { expenseId: meal.expenseId, versionNo: edited.versionNo },
    ]);
    const mine = actorRpcValue(await peer.client.rpc("get_my_expense_contents", {}), decodeMyExpenseContents);
    expect(
      mine.map(({ groupId: rowGroup, expenseId, versionNo }) => ({ groupId: rowGroup, expenseId, versionNo })),
    ).toEqual([{ groupId, expenseId: meal.expenseId, versionNo: edited.versionNo }]);
    expect(await expectRpcError(peer.client.rpc("get_expense_contents", { p_group_id: groupId, p_limit: 0 }))).toBe(
      "invalid_argument",
    );
    expect(await expectRpcError(peer.client.rpc("get_my_expense_contents", { p_limit: 0 }))).toBe("invalid_argument");
  });
});
