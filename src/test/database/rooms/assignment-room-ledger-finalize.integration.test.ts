import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { decodeRoomFinalizationParticipants } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { ActorProjection, E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { closedActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

const HOST_PAYS = [{ participantIndex: 0, amountCents: 6_000 }];

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function nets({ balances }: ActorProjection): Map<string, number> {
  return new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

async function roomRow(roomId: string) {
  const { rows } = await withPg((db) =>
    db.query<{ status: string; revision: number; ledger_expense_id: string | null }>(
      "select status, revision::int, ledger_expense_id from public.assignment_rooms where id = $1",
      [roomId],
    ),
  );
  return rows[0];
}

/** Resolves once a backend running `query` waits on a lock, so the next racer queues behind it. */
async function queuedOnLock(query: string): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const { rows } = await withPg((db) =>
      db.query<{ queued: boolean }>(
        "select exists (select 1 from pg_stat_activity where state = 'active' and wait_event_type = 'Lock' and query ilike $1) as queued",
        [`%${query}%`],
      ),
    );
    if (rows[0].queued) return;
  }
  throw new Error(`${query} never queued behind the held lock`);
}

async function memberAndRoom(guests: readonly string[], owner?: "member") {
  const [ana, bruno, carla] = await createTestUsers(3);
  const groupId =
    owner === "member"
      ? await createKeyedGroup({ owner: carla, accepted: [ana, bruno] })
      : await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member, third] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
  const room = await closedActorRoom(host, {
    hostName: ana.name,
    groupTarget: { kind: "existing", groupId },
    accounts: [member],
    guests,
    anon: anonClient(),
  });
  return { host, member, third, groupId, room, hostName: ana.name };
}

describe.skipIf(!isIntegrationTestReady)("encrypted room finalization", () => {
  let databaseUrl = "";

  beforeAll(() => {
    databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
  });

  it("finalizes a room into a room-bound first version its participants can open", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const room = await closedActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [member, joiner],
      guests: ["Dani"],
      anon: anonClient(),
    });
    const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
    const { room: finalized, ack } = await prepared.send();

    expect(ack).toMatchObject({ groupId, expenseId: room.roomId, versionNo: 1 });
    expect(ack.eventId).not.toBeNull();
    expect(finalized.room).toMatchObject({ status: "finalized", revision: room.view.room.revision + 1 });
    expect(finalized.room).not.toHaveProperty("currentBill");
    const [guest] = prepared.bindings.filter(({ kind }) => kind === "guest");
    expect(nets(await expectActorsAgree([host, member, joiner], groupId))).toEqual(
      new Map([
        [ana.id, 4_500],
        [bruno.id, -1_500],
        [carla.id, -1_500],
        [guest.participantId, -1_500],
      ]),
    );

    const stored = await withPg((db) =>
      db.query<{ room_bill_ct: string; guest_keyring_epoch: number; ledger_guest_id: string }>(
        `select v.room_bill_ct::text, r.guest_keyring_epoch, p.ledger_guest_id
       from public.ledger_expense_versions v
       join public.assignment_rooms r on r.ledger_expense_id = v.expense_id
       join public.assignment_room_participants p on p.room_id = r.id and p.ledger_guest_id is not null
       where v.expense_id = $1`,
        [room.roomId],
      ),
    );
    expect(stored.rows).toEqual([
      {
        room_bill_ct: expect.stringMatching(/^\\x/),
        guest_keyring_epoch: 1,
        ledger_guest_id: guest.participantId,
      },
    ]);
    for (const roomKey of [room.roomKey, await host.openRoomKey(room.roomId), await member.openRoomKey(room.roomId)]) {
      expect(
        await openRoomBill({
          roomId: room.roomId,
          key: await importAeadKey(roomKey),
          versionNo: 1,
          lifecycle: "active",
          ct: fromPgBytea(stored.rows[0].room_bill_ct),
        }),
      ).toEqual({ bill: prepared.bill, participantIndexes: prepared.participantIndexes });
    }
  });

  it("creates the new target group with the host's epoch-1 wrap and the account joiners as members", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, joiner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const room = await closedActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: "Viagem" },
      accounts: [joiner],
      guests: [],
      anon: anonClient(),
    });
    const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });

    expect((await prepared.send()).ack).toMatchObject({ groupId: prepared.groupId, versionNo: 1 });
    expect(prepared.guestKeyring).toBeNull();
    expect(nets(await expectActorsAgree([host, joiner], prepared.groupId))).toEqual(
      new Map([
        [ana.id, 3_000],
        [bruno.id, -3_000],
      ]),
    );
    const { rows } = await withPg((db) =>
      db.query(
        `select gm.user_id, gm.status::text, (select count(*)::int from public.group_epochs e where e.group_id = gm.group_id) as epochs
       from public.group_members gm where gm.group_id = $1`,
        [prepared.groupId],
      ),
    );
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { user_id: ana.id, status: "accepted", epochs: 1 },
        { user_id: bruno.id, status: "accepted", epochs: 1 },
      ]),
    );
  });

  it("keeps finalization with the host and refuses stale, mismatched or malformed preparations", async () => {
    const { host, member, groupId, room, hostName } = await memberAndRoom(["Dani"]);
    const anon = anonClient();
    const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
    const { args, ledger, bindings, guestKeyring } = prepared;
    const routes = { p_room_id: room.roomId, p_expected_revision: room.view.room.revision };

    expect(await expectRpcError(member.client.rpc("get_room_finalization_participants", routes))).toBe(
      "room_host_required",
    );
    expect(await expectRpcError(member.client.rpc("finalize_assignment_room", args))).toBe("room_host_required");
    expect(await expectRpcError(anon.rpc("get_room_finalization_participants", routes))).toMatch(/permission denied/i);
    expect(await expectRpcError(anon.rpc("finalize_assignment_room", args))).toMatch(/permission denied/i);

    const refusals: Array<[typeof args, string]> = [
      [{ ...args, p_ledger: { ...ledger, p_group_id: crypto.randomUUID() } }, "invalid_argument"],
      [{ ...args, p_ledger: { ...ledger, p_receipt_digest: ledger.p_prev_hash } }, "invalid_argument"],
      [{ ...args, p_ledger: { ...ledger, p_money_ct: "c2VhbGVk" } }, "invalid_argument"],
      [{ ...args, p_group_keyring: { groupId } }, "invalid_argument"],
      [{ ...args, p_guest_keyring: null }, "invalid_argument"],
      [{ ...args, p_bindings: "nada" }, "invalid_argument"],
      [{ ...args, p_bindings: bindings.slice(1) }, "stale_version"],
      [{ ...args, p_bindings: bindings.map((binding) => ({ ...binding, kind: "user" })) }, "stale_version"],
      [{ ...args, p_guest_keyring: { ...guestKeyring, epoch: 2 } }, "stale_epoch"],
      [{ ...args, p_expected_revision: room.view.room.revision - 1 }, "stale_version"],
    ];
    for (const [variant, code] of refusals) {
      expect(await expectRpcError(host.client.rpc("finalize_assignment_room", variant))).toBe(code);
    }

    const [item] = room.view.room.items;
    const emptied = actorRpcValue(
      await host.client.rpc("set_assignment_room_item_claims", {
        p_room_id: room.roomId,
        p_item_id: item.id,
        p_expected_item_revision: item.revision,
        p_claims: room.view.room.participants.map(({ id }) => ({ participantId: id, ticks: 0 })),
      }),
      decodeSealedRoomView,
    );
    expect(
      await expectRpcError(
        host.client.rpc("finalize_assignment_room", {
          ...args,
          p_expected_revision: emptied.room.revision,
        }),
      ),
    ).toBe("room_incomplete");

    const open = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header: { title: "Café", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
      items: [
        {
          description: "Pão",
          quantityMilliunits: 1_000,
          unitPriceCents: 500,
          totalPriceCents: 500,
          splitMode: "per_unit",
        },
      ],
      participants: [{ id: crypto.randomUUID(), displayName: hostName, userId: host.userId }],
    });
    const openRoutes = { p_room_id: open.roomId, p_expected_revision: (await open.send()).view.room.revision };
    expect(await expectRpcError(host.client.rpc("get_room_finalization_participants", openRoutes))).toBe(
      "room_incomplete",
    );
    expect((await host.client.rpc("cancel_assignment_room", openRoutes)).error).toBeNull();
    expect(await expectRpcError(host.client.rpc("get_room_finalization_participants", openRoutes))).toBe(
      "room_cancelled",
    );

    expect((await expectActorsAgree([host, member], groupId)).balances).toEqual([]);
    expect(await roomRow(room.roomId)).toMatchObject({ status: "closed", ledger_expense_id: null });
  });

  it("binds later versions to the host's room path and replays the original position", async () => {
    const { host, member, groupId, room } = await memberAndRoom([]);
    const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
    const { room: finalized, ack } = await prepared.send();
    const expense = { groupId, expenseId: room.roomId };
    const payers = [
      { participantIndex: 0, amountCents: 3_000 },
      { participantIndex: 1, amountCents: 3_000 },
    ];
    const split = { header: prepared.header, payload: { ...prepared.payload, payers } };
    const roomBill = { roomId: room.roomId, roomKey: room.roomKey, participantIndexes: prepared.participantIndexes };

    const ordinary = await host.prepareEdit({ ...expense, expectedVersionNo: 1, ...split });
    expect(await expectRpcError(host.client.rpc("append_expense_version", ordinary.args))).toBe("invalid_argument");

    const edit = await host.prepareRoomVersion({
      ...roomBill,
      bill: { ...prepared.bill, payers },
      write: { kind: "edit", input: { ...expense, expectedVersionNo: 1, ...split } },
    });
    const edited = await edit.send();
    expect(edited).toMatchObject({ expenseId: room.roomId, versionNo: 2 });
    expect(await edit.send()).toEqual({ ...edited, eventId: null });
    const outsiderVersion = { p_room_id: room.roomId, p_version: edit.args, p_room_bill_ct: "\\xab" };
    expect(await expectRpcError(member.client.rpc("append_room_expense_version", outsiderVersion))).toBe(
      "room_host_required",
    );
    expect(await expectRpcError(anonClient().rpc("append_room_expense_version", outsiderVersion))).toMatch(
      /permission denied/i,
    );
    expect((await expectActorsAgree([host, member], groupId)).balances).toEqual([]);
    const replayed = await prepared.send();
    expect(replayed).toMatchObject({ ack: { ...ack, eventId: null } });
    expect(replayed.room).not.toHaveProperty("currentBill");

    await (
      await host.prepareRoomVersion({
        ...roomBill,
        participantIndexes: [],
        bill: {
          ...prepared.bill,
          items: [],
          itemAssignments: null,
          participants: [],
          shares: [],
          payers: [],
          totalCents: 0,
        },
        write: { kind: "lifecycle", lifecycle: "deleted", input: expense },
      })
    ).send();
    expect(await expectRpcError(host.client.rpc("finalize_assignment_room", prepared.args))).toBe("expense_deleted");
    await (
      await host.prepareRoomVersion({
        ...roomBill,
        bill: { ...prepared.bill, payers },
        write: { kind: "lifecycle", lifecycle: "active", input: expense },
      })
    ).send();
    expect(await prepared.send()).toMatchObject({ ack: { ...ack, eventId: null } });
    expect((await expectActorsAgree([host, member], groupId)).balances).toEqual([]);
    expect(await roomRow(room.roomId)).toMatchObject({ status: "finalized", revision: finalized.room.revision + 3 });
  });

  it("lets one of two concurrent finalizations create the expense and replays it for the other", async () => {
    const { host, member, groupId, room } = await memberAndRoom(["Dani"]);
    const attempts = await Promise.all(
      Array.from({ length: 2 }, () =>
        host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS }),
      ),
    );

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || $1, 0))",
        lockParams: [room.roomId],
        queryContains: ["finalize_assignment_room"],
        expectedRacers: 2,
      },
      () => Promise.all(attempts.map((attempt) => attempt.send())),
    );

    expect(contention.observed).toBe(true);
    const acks = result.map(({ ack }) => ack);
    const created = acks.findIndex(({ eventId }) => eventId !== null);
    expect(acks.filter(({ eventId }) => eventId !== null)).toHaveLength(1);
    expect(acks[1 - created]).toEqual({ ...acks[created], eventId: null });
    const [guest] = attempts[created].bindings.filter(({ kind }) => kind === "guest");
    expect(nets(await expectActorsAgree([host, member], groupId)).get(guest.participantId)).toBe(-2_000);
  });

  it("holds each linked edit, deletion and restore behind an in-flight finalization and replays without a second bump", async () => {
    const { host, groupId, room } = await memberAndRoom([]);
    const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
    const { room: finalized } = await prepared.send();
    const expense = { groupId, expenseId: room.roomId };
    const payers = [
      { participantIndex: 0, amountCents: 3_000 },
      { participantIndex: 1, amountCents: 3_000 },
    ];
    const split = { header: prepared.header, payload: { ...prepared.payload, payers } };
    const roomBill = { roomId: room.roomId, roomKey: room.roomKey, participantIndexes: prepared.participantIndexes };
    const holdFinalize = <T>(send: () => Promise<T>) =>
      forceLockContentionRace(
        databaseUrl,
        {
          lockSql: "select pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || $1, 0))",
          lockParams: [room.roomId],
          queryContains: ["append_room_expense_version"],
          expectedRacers: 1,
        },
        send,
      );

    const edit = await host.prepareRoomVersion({
      ...roomBill,
      bill: { ...prepared.bill, payers },
      write: { kind: "edit", input: { ...expense, expectedVersionNo: 1, ...split } },
    });
    const edited = await holdFinalize(() => edit.send());
    expect(edited.contention.observed).toBe(true);
    expect(edited.result).toMatchObject({ expenseId: room.roomId, versionNo: 2 });
    expect(edited.result.eventId).not.toBeNull();
    expect(await roomRow(room.roomId)).toMatchObject({ revision: finalized.room.revision + 1 });
    expect(await edit.send()).toEqual({ ...edited.result, eventId: null });
    expect(await roomRow(room.roomId)).toMatchObject({ revision: finalized.room.revision + 1 });

    const deletion = await host.prepareRoomVersion({
      ...roomBill,
      participantIndexes: [],
      bill: {
        ...prepared.bill,
        items: [],
        itemAssignments: null,
        participants: [],
        shares: [],
        payers: [],
        totalCents: 0,
      },
      write: { kind: "lifecycle", lifecycle: "deleted", input: expense },
    });
    const deleted = await holdFinalize(() => deletion.send());
    expect(deleted.contention.observed).toBe(true);
    expect(deleted.result).toMatchObject({ expenseId: room.roomId, versionNo: 3 });
    expect(await roomRow(room.roomId)).toMatchObject({ revision: finalized.room.revision + 2 });

    const restore = await host.prepareRoomVersion({
      ...roomBill,
      bill: { ...prepared.bill, payers },
      write: { kind: "lifecycle", lifecycle: "active", input: expense },
    });
    const restored = await holdFinalize(() => restore.send());
    expect(restored.contention.observed).toBe(true);
    expect(restored.result).toMatchObject({ expenseId: room.roomId, versionNo: 4 });
    expect(await roomRow(room.roomId)).toMatchObject({ status: "finalized", revision: finalized.room.revision + 3 });
  });

  it.each([true, false])(
    "orders a finalization against the host correcting the closed room (finalize first: %s)",
    async (finalizeFirst) => {
      const { host, member, groupId, room } = await memberAndRoom([]);
      const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
      const [item] = room.view.room.items;
      const lead = finalizeFirst ? "finalize_assignment_room" : "set_assignment_room_item_claims";

      const { result, contention } = await forceLockContentionRace(
        databaseUrl,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [room.roomId],
          queryContains: ["finalize_assignment_room", "set_assignment_room_item_claims"],
          expectedRacers: 2,
          expectedLockWaiters: 2,
        },
        () =>
          Promise.allSettled([
            (finalizeFirst ? Promise.resolve() : queuedOnLock(lead)).then(() => prepared.send()),
            (finalizeFirst ? queuedOnLock(lead) : Promise.resolve()).then(() =>
              host.client.rpc("set_assignment_room_item_claims", {
                p_room_id: room.roomId,
                p_item_id: item.id,
                p_expected_item_revision: item.revision,
                p_claims: room.view.room.participants.map(({ id }, index) => ({
                  participantId: id,
                  ticks: index === 0 ? ROOM_TICKS_PER_UNIT : 0,
                })),
              }),
            ),
          ]),
      );

      expect(contention.observed).toBe(true);
      const [finalize, correction] = result;
      if (correction.status === "rejected") throw correction.reason;
      if (finalizeFirst) {
        expect(finalize.status).toBe("fulfilled");
        expect(correction.value.error?.message).toBe("room_closed");
        expect(nets(await expectActorsAgree([host, member], groupId))).toEqual(
          new Map([
            [host.userId, 3_000],
            [member.userId, -3_000],
          ]),
        );
        return;
      }
      expect(finalize).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
      const corrected = await openSealedRoomView(
        actorRpcValue(correction.value, decodeSealedRoomView),
        await importAeadKey(room.roomKey),
      );
      if (corrected.role !== "host") throw new Error("expected the host view of the corrected room");
      await (await host.prepareRoomFinalize({ view: corrected, roomKey: room.roomKey, payers: HOST_PAYS })).send();
      expect((await expectActorsAgree([host, member], groupId)).balances).toEqual([]);
    },
  );

  it.each([true, false])(
    "orders a finalization against removing an account joiner from the group (finalize first: %s)",
    async (finalizeFirst) => {
      const { host, member, third: creator, groupId, room } = await memberAndRoom([], "member");
      const prepared = await host.prepareRoomFinalize({ view: room.view, roomKey: room.roomKey, payers: HOST_PAYS });
      const lead = finalizeFirst ? "finalize_assignment_room" : "remove_member";

      const { result, contention } = await forceLockContentionRace(
        databaseUrl,
        {
          lockSql: "select id from public.groups where id = $1 for update",
          lockParams: [groupId],
          queryContains: ["finalize_assignment_room", "remove_member"],
          expectedRacers: 2,
          expectedLockWaiters: 2,
        },
        () =>
          Promise.allSettled([
            (finalizeFirst ? Promise.resolve() : queuedOnLock(lead)).then(() => prepared.send()),
            (finalizeFirst ? queuedOnLock(lead) : Promise.resolve()).then(() =>
              creator.client.rpc("remove_member", { p_group_id: groupId, p_user_id: member.userId }),
            ),
          ]),
      );

      expect(contention.observed).toBe(true);
      const [finalize, removal] = result;
      expect(removal.status === "fulfilled" ? removal.value.error : removal.reason).toBeNull();
      const agreeing: E2eeActor[] = [host, creator];
      if (finalizeFirst) {
        expect(finalize.status).toBe("fulfilled");
        expect(nets(await expectActorsAgree(agreeing, groupId))).toEqual(
          new Map([
            [host.userId, 3_000],
            [member.userId, -3_000],
          ]),
        );
        return;
      }
      expect(finalize).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
      expect((await expectActorsAgree(agreeing, groupId)).balances).toEqual([]);
      const routes = actorRpcValue(
        await host.client.rpc("get_room_finalization_participants", {
          p_room_id: room.roomId,
          p_expected_revision: room.view.room.revision,
        }),
        decodeRoomFinalizationParticipants,
      );
      expect(routes.find(({ userId }) => userId === null)).toBeDefined();
      expect(await roomRow(room.roomId)).toMatchObject({ status: "closed", ledger_expense_id: null });
    },
  );
});
