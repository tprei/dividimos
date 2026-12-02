import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { equalBytes, toPgBytea } from "@/lib/e2ee/bytes";
import { openRoomBill, sealRoomBill, type RoomBillIndex } from "@/lib/e2ee/room-bill";
import { decodeLedgerRoomKey } from "@/lib/ledger/decode";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  createE2eeActor, createTestUsers, expectRpcError, withPg, type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { AssignmentBillBreakdown } from "@/types/assignment-room";
import type { Database } from "@/types/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const header = {
  title: "Almoço",
  occurredOn: "2026-11-27",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
};

const items = [
  { description: "Prato feito", quantityMilliunits: 1_000, unitPriceCents: 2_500, totalPriceCents: 2_500 },
];

function participants(host: TestUser, extra: readonly TestUser[] = []) {
  return [
    { id: crypto.randomUUID(), displayName: host.name, userId: host.id },
    ...extra.map((user) => ({ id: crypto.randomUUID(), displayName: user.name, userId: user.id })),
  ];
}

const BILL: AssignmentBillBreakdown = {
  status: "active",
  versionNo: 1,
  title: "Almoço",
  occurredOn: "2026-11-27",
  items: [{ description: "Prato feito", quantityMilliunits: 1_000, unitPriceCents: 2_500, totalPriceCents: 2_500 }],
  itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 2_600 }],
  participants: [
    { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false },
    { participantIndex: 1, displayName: "Bruno", avatarUrl: null, isGuest: true },
  ],
  shares: [2_600, 0],
  payers: [{ participantIndex: 0, amountCents: 2_600 }],
  totalCents: 2_600,
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
};

function rowKeys(value: unknown): string[] {
  if (typeof value !== "object" || value === null) throw new Error("expected an object row");
  return Object.keys(value).sort();
}

describe.skipIf(!isIntegrationTestReady)("keyed assignment room access", () => {
  it("serves the room key to the host and accepted members, and seals bills under it", async () => {
    const [ana, bruno, carla, diego, elisa] = await createTestUsers(5);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, elisa], invited: [carla] });
    const [host, peer, outsider] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(diego),
    ]);

    const room = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      participants: participants(ana, [bruno]),
    });
    const { view } = await room.send();

    expect(view.role).toBe("host");

    const ownerWrap = actorRpcValue(await host.client.rpc("get_assignment_room_key", { p_room_id: room.roomId }), decodeLedgerRoomKey);
    expect(ownerWrap.kind).toBe("owner");
    expect(ownerWrap.ct).toMatch(/^\\x[0-9a-f]+$/);

    const rawOwnerRow = (await host.client.rpc("get_assignment_room_key", { p_room_id: room.roomId })).data;
    expect(rowKeys(rawOwnerRow)).toEqual(["ct", "kind"]);
    const rawGroupRow = (await peer.client.rpc("get_assignment_room_key", { p_room_id: room.roomId })).data;
    expect(rowKeys(rawGroupRow)).toEqual(["ct", "epoch", "groupId", "kind"]);
    expect(equalBytes(await host.openRoomKey(room.roomId), room.roomKey)).toBe(true);
    expect(equalBytes(await peer.openRoomKey(room.roomId), room.roomKey)).toBe(true);

    const memberWithoutRow = await createE2eeActor(elisa);
    expect(equalBytes(await memberWithoutRow.openRoomKey(room.roomId), room.roomKey)).toBe(true);

    if (view.role !== "host") throw new Error("expected the host view");
    const indexes: RoomBillIndex[] = view.room.participants
      .filter(({ removed }) => !removed)
      .map(({ id }, index) => ({ roomParticipantId: id, index }));
    const billKey = await importAeadKey(await peer.openRoomKey(room.roomId));
    const opened = await openRoomBill({
      roomId: room.roomId,
      key: billKey,
      versionNo: 1,
      lifecycle: "active",
      ct: await sealRoomBill({ roomId: room.roomId, key: billKey, bill: BILL, participantIndexes: indexes }),
    });
    expect(opened.bill).toEqual(BILL);
    expect(opened.participantIndexes).toEqual(indexes);

    const stored = await withPg((db) => db.query<{
      room_owner_key_ct: string; room_key_ct: string; room_key_epoch: number; ledger_expense_id: string | null;
    }>(
      "select room_owner_key_ct::text, room_key_ct::text, room_key_epoch, ledger_expense_id from public.assignment_rooms where id = $1",
      [room.roomId],
    ));
    expect(stored.rows[0]).toMatchObject({ room_key_epoch: 1, ledger_expense_id: null });
    expect(stored.rows[0].room_owner_key_ct).toMatch(/^\\x/);
    expect(stored.rows[0].room_key_ct).toMatch(/^\\x/);

    const replayed = await room.send();
    expect(replayed.view.room.id).toBe(room.roomId);
    expect(equalBytes(await peer.openRoomKey(room.roomId), room.roomKey)).toBe(true);

    const invited = await createE2eeActor(carla);
    for (const client of [invited.client, outsider.client]) {
      expect(await expectRpcError(client.rpc("get_assignment_room_key", { p_room_id: room.roomId }))).toBe("not_a_member");
    }
    expect(await expectRpcError(anonClient().rpc("get_assignment_room_key", { p_room_id: room.roomId })))
      .toMatch(/permission denied/i);
  });

  it("denies the key to removed and blocked members of the target group", async () => {
    const [ana, bruno, diego] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const otherGroup = await createKeyedGroup({ owner: ana, accepted: [diego] });
    const host = await createE2eeActor(ana);

    const removedRoom = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      participants: participants(ana, [bruno]),
    });
    await removedRoom.send();
    const brunoRow = await withPg((db) => db.query<{ id: string }>(
      "select id from public.assignment_room_participants where room_id = $1 and user_id = $2",
      [removedRoom.roomId, bruno.id],
    ));
    const { error } = await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: removedRoom.roomId,
      p_participant_id: brunoRow.rows[0].id,
      p_expected_revision: 1,
      p_join_token: removedRoom.joinToken,
    });
    expect(error).toBeNull();
    expect(await expectRpcError((await createE2eeActor(bruno)).client.rpc("get_assignment_room_key", { p_room_id: removedRoom.roomId })))
      .toBe("not_a_member");

    const blockedRoom = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId: otherGroup },
      header,
      items,
      participants: participants(ana),
    });
    await blockedRoom.send();
    const diegoActor = await createE2eeActor(diego);
    const { error: blockError } = await diegoActor.client.rpc("block_user", { p_user_id: ana.id });
    expect(blockError).toBeNull();
    expect(await expectRpcError(diegoActor.client.rpc("get_assignment_room_key", { p_room_id: blockedRoom.roomId })))
      .toBe("not_a_member");
  });

  it("keeps the owner wrap as the only entry for new-target rooms and keyless rooms", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    const newTarget = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "new", name: "Viagem" },
      header,
      items,
      participants: participants(ana),
    });
    await newTarget.send();
    expect(newTarget.groupKey).toBeNull();
    expect(equalBytes(await host.openRoomKey(newTarget.roomId), newTarget.roomKey)).toBe(true);
    expect(await expectRpcError(peer.client.rpc("get_assignment_room_key", { p_room_id: newTarget.roomId })))
      .toBe("not_a_member");

    const { error } = await host.client.rpc("create_assignment_room", {
      p_room_id: crypto.randomUUID(),
      p_group_target: { kind: "new", name: "Jantar" },
      p_header: header,
      p_items: items,
      p_participants: participants(ana),
      p_join_token: `armj1_${"B".repeat(43)}`,
    });
    expect(error).toBeNull();
    const keyless = await withPg((db) => db.query<{ id: string }>(
      "select id from public.assignment_rooms where group_target->>'name' = 'Jantar'"));
    expect(await expectRpcError(host.client.rpc("get_assignment_room_key", { p_room_id: keyless.rows[0].id })))
      .toBe("invalid_argument");
  });

  it("rejects malformed wraps and rooms whose group epoch moved", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const host = await createE2eeActor(ana);
    const base = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      participants: participants(ana, [bruno]),
    });
    if (base.groupKey === null) throw new Error("expected a group wrap");
    const groupCt = toPgBytea(base.groupKey.ct);

    const malformed = [
      { ...base.args, p_group_room_key: null },
      { ...base.args, p_room_owner_key_ct: null },
      { ...base.args, p_group_room_key: { epoch: 1 } },
      { ...base.args, p_group_room_key: { epoch: 1, ct: groupCt, extra: 1 } },
      { ...base.args, p_group_room_key: { epoch: 0, ct: groupCt } },
      { ...base.args, p_group_room_key: { epoch: 1.5, ct: groupCt } },
      { ...base.args, p_group_room_key: { epoch: 1, ct: "\\xabc" } },
      { ...base.args, p_group_room_key: { epoch: 1, ct: "zz" } },
      { ...base.args, p_room_owner_key_ct: `\\x${"ab".repeat(257)}` },
    ];
    for (const args of malformed) {
      expect(await expectRpcError(host.client.rpc("create_keyed_assignment_room", args as never))).toBe("invalid_argument");
    }
    expect(await expectRpcError(host.client.rpc("create_keyed_assignment_room", {
      ...base.args, p_group_room_key: { epoch: 2, ct: groupCt },
    } as never))).toBe("stale_epoch");
    const fresh = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "new", name: "Passeio" },
      header,
      items,
      participants: participants(ana),
    });
    expect(await expectRpcError(host.client.rpc("create_keyed_assignment_room", {
      ...fresh.args, p_group_room_key: { epoch: 1, ct: groupCt },
    }))).toBe("invalid_argument");

    await withPg((db) => db.query(
      "update public.groups set rotation_required_at = now() where id = $1", [groupId]));
    expect(await expectRpcError(host.client.rpc("create_keyed_assignment_room", base.args)))
      .toBe("epoch_rotation_required");
    await withPg((db) => db.query(
      "update public.groups set rotation_required_at = null where id = $1", [groupId]));

    const cancelled = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      participants: participants(ana, [bruno]),
    });
    await cancelled.send();
    const { error: cancelError } = await host.client.rpc("cancel_assignment_room", {
      p_room_id: cancelled.roomId,
      p_expected_revision: 1,
    });
    expect(cancelError).toBeNull();
    for (const actor of [host, await createE2eeActor(bruno)]) {
      expect(await expectRpcError(actor.client.rpc("get_assignment_room_key", { p_room_id: cancelled.roomId })))
        .toBe("room_cancelled");
    }
  });

  it("keeps the structural draft writer out of every client role while the keyed constructor stays callable", async () => {
    const { rows: [writer] } = await withPg((pg) =>
      pg.query<{ anon: boolean; authenticated: boolean; service_role: boolean; public_execute: boolean; keyed_authenticated: boolean }>(
        `SELECT has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
                has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
                EXISTS (SELECT 1 FROM aclexplode(p.proacl) AS a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute,
                has_function_privilege('authenticated', 'public.create_keyed_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text, bytea, jsonb)', 'EXECUTE') AS keyed_authenticated
           FROM pg_proc p
          WHERE p.oid = 'public.create_assignment_room_draft(uuid, jsonb, jsonb, jsonb, jsonb, text)'::regprocedure`,
      ),
    );
    expect(writer).toEqual({
      anon: false, authenticated: false, service_role: false, public_execute: false, keyed_authenticated: true,
    });
  });
});
