import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { type ActorRoom, type ActorRoomSlot, anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import type { AssignmentRoomView } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";

type Client = SupabaseClient<Database>;
type RpcResult = Parameters<typeof actorRpcValue>[0];

const HOST_NAME = "Ana";
const HEADER = {
  title: "Jantar",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};
const PIZZA: CreateAssignmentRoomInput["items"][number] = {
  description: "Pizza",
  quantityMilliunits: 1_000,
  unitPriceCents: 4_000,
  totalPriceCents: 4_000,
  splitMode: "per_unit",
};
const CHURRASCO: CreateAssignmentRoomInput["items"][number] = {
  description: "Churrasco",
  quantityMilliunits: 20_000,
  unitPriceCents: 1_000,
  totalPriceCents: 20_000,
  splitMode: "per_unit",
};
const UNKNOWN_TOKEN = `armm1_${"A".repeat(43)}`;

let host: E2eeActor;
let joiner: E2eeActor;
let anon: Client;

function openRoom(item: typeof PIZZA): Promise<ActorRoom> {
  return openActorRoom(host, {
    hostName: HOST_NAME,
    groupTarget: { kind: "new", name: "Conta compartilhada" },
    header: HEADER,
    items: [item],
  });
}

async function viewOf(room: ActorRoom, call: PromiseLike<RpcResult>): Promise<AssignmentRoomView> {
  const wire = actorRpcValue(await call, decodeSealedRoomView);
  return room.track(await openSealedRoomView(wire, await importAeadKey(room.roomKey)));
}

function itemId(room: ActorRoom): string {
  return room.snapshot().items[0].id;
}

function itemRevision(room: ActorRoom): number {
  return room.snapshot().items[0].revision;
}

function ticksOf(room: ActorRoom): Record<string, number> {
  return Object.fromEntries(
    room.snapshot().claims.map((claim): [string, number] => [claim.participantId, claim.ticks]),
  );
}

function participantOf(room: ActorRoom, participantId: string) {
  return room.snapshot().participants.find((participant) => participant.id === participantId);
}

async function expectBump(room: ActorRoom, change: () => Promise<unknown>): Promise<void> {
  const itemBefore = itemRevision(room);
  const roomBefore = room.snapshot().revision;
  await change();
  expect(itemRevision(room)).toBe(itemBefore + 1);
  expect(room.snapshot().revision).toBe(roomBefore + 1);
}

function shareCall(client: Client, room: ActorRoom, token: string | null, participantId: string, member: boolean) {
  return client.rpc("set_assignment_room_share_member", {
    p_room_id: room.roomId,
    p_item_id: itemId(room),
    p_member_token: token as never,
    p_participant_id: participantId,
    p_member: member,
  });
}

function setShare(
  client: Client,
  room: ActorRoom,
  token: string | null,
  participantId: string,
  member: boolean,
): Promise<AssignmentRoomView> {
  return viewOf(room, shareCall(client, room, token, participantId, member));
}

function markDone(client: Client, room: ActorRoom, token: string, done: boolean): Promise<AssignmentRoomView> {
  return viewOf(
    room,
    client.rpc("set_assignment_room_participant_done", {
      p_room_id: room.roomId,
      p_member_token: token,
      p_done: done,
    }),
  );
}

function switchMode(
  room: ActorRoom,
  splitMode: string,
  expectedItemRevision = itemRevision(room),
): Promise<AssignmentRoomView> {
  return viewOf(
    room,
    host.client.rpc("set_assignment_room_item_split_mode", {
      p_room_id: room.roomId,
      p_item_id: itemId(room),
      p_expected_item_revision: expectedItemRevision,
      p_split_mode: splitMode,
    }),
  );
}

describe.skipIf(!isIntegrationTestReady)("assignment room share membership", () => {
  beforeAll(async () => {
    const [hostUser, joinerUser] = await createTestUsers(2);
    host = await createE2eeActor(hostUser);
    joiner = await createE2eeActor(joinerUser);
    anon = anonymousVisitor();
  });

  it("moves shares as members join, switch in and leave", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    await expectBump(room, () => setShare(host.client, room, null, room.hostParticipantId, true));
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 120_000 });
    await expectBump(room, () => setShare(anon, room, bia.memberToken, bia.participantId, true));
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 60_000, [bia.participantId]: 60_000 });
    const caio = await room.join(joiner.client, "Caio");
    await expectBump(room, () => setShare(joiner.client, room, caio.memberToken, caio.participantId, true));
    expect(ticksOf(room)).toEqual({
      [room.hostParticipantId]: 40_000,
      [bia.participantId]: 40_000,
      [caio.participantId]: 40_000,
    });
    await expectBump(room, () => setShare(host.client, room, null, caio.participantId, false));
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 60_000, [bia.participantId]: 60_000 });
    await expectBump(room, () => setShare(anon, room, bia.memberToken, bia.participantId, false));
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 120_000 });
  });

  it("splits churrasco across seven members with the remainder on the host", async () => {
    const room = await openRoom(CHURRASCO);
    await switchMode(room, "shared");
    const guests: ActorRoomSlot[] = [];
    for (const name of ["Bia", "Caio", "Dani", "Eli", "Fabi", "Gabi"]) {
      guests.push(await room.join(anon, name));
    }
    for (const guest of [...guests].reverse()) {
      await setShare(anon, room, guest.memberToken, guest.participantId, true);
    }
    await setShare(host.client, room, null, room.hostParticipantId, true);
    expect(ticksOf(room)).toEqual({
      [room.hostParticipantId]: 342_858,
      ...Object.fromEntries(guests.map((guest): [string, number] => [guest.participantId, 342_857])),
    });
  });

  it("admits two guests racing to share the same item", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    const caio = await room.join(anon, "Caio");
    const revisionBefore = itemRevision(room);
    const race = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL!,
      {
        lockSql: "select id from public.assignment_rooms where id = $1 for update",
        lockParams: [room.roomId],
        queryContains: ["set_assignment_room_share_member"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        Promise.all([
          shareCall(anon, room, bia.memberToken, bia.participantId, true),
          shareCall(anon, room, caio.memberToken, caio.participantId, true),
        ]),
    );
    expect(race.contention.observed).toBe(true);
    expect(race.result.map((response) => response.error)).toEqual([null, null]);
    await viewOf(
      room,
      host.client.rpc("get_assignment_room", {
        p_room_id: room.roomId,
        p_member_token: null as never,
      }),
    );
    expect(ticksOf(room)).toEqual({ [bia.participantId]: 60_000, [caio.participantId]: 60_000 });
    expect(itemRevision(room)).toBe(revisionBefore + 2);
  });

  it("treats a repeated add as a no-op and drops the claim row after the last leave", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    const roomBefore = room.snapshot().revision;
    const itemBefore = itemRevision(room);
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    expect(room.snapshot().revision).toBe(roomBefore);
    expect(itemRevision(room)).toBe(itemBefore);
    expect(ticksOf(room)).toEqual({ [bia.participantId]: 120_000 });
    await setShare(anon, room, bia.memberToken, bia.participantId, false);
    expect(ticksOf(room)).toEqual({});
    const { rows } = await withPg((db) =>
      db.query<{ count: number }>(
        "select count(*)::int as count from public.assignment_room_claims where room_id = $1",
        [room.roomId],
      ),
    );
    expect(rows).toEqual([{ count: 0 }]);
  });

  it("rejects tokens and seats the caller does not hold", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    const caio = await room.join(anon, "Caio");
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    expect(await expectRpcError(shareCall(anon, room, bia.memberToken, caio.participantId, true))).toBe(
      "not_a_member",
    );
    expect(await expectRpcError(shareCall(anon, room, UNKNOWN_TOKEN, bia.participantId, true))).toBe(
      "invalid_token",
    );
    expect(await expectRpcError(shareCall(anon, room, "armm1_short", bia.participantId, true))).toBe(
      "invalid_token",
    );
    expect(await expectRpcError(shareCall(anon, room, null, bia.participantId, true))).toBe("unauthenticated");
    expect(await expectRpcError(shareCall(host.client, room, null, crypto.randomUUID(), true))).toBe(
      "not_a_member",
    );
    expect(
      await expectRpcError(
        host.client.rpc("set_assignment_room_share_member", {
          p_room_id: room.roomId,
          p_item_id: crypto.randomUUID(),
          p_member_token: null as never,
          p_participant_id: room.hostParticipantId,
          p_member: true,
        }),
      ),
    ).toBe("item_unavailable");
    expect(
      await expectRpcError(
        host.client.rpc("set_assignment_room_share_member", {
          p_room_id: room.roomId,
          p_item_id: itemId(room),
          p_member_token: null as never,
          p_participant_id: room.hostParticipantId,
          p_member: null as never,
        }),
      ),
    ).toBe("invalid_argument");
  });

  it("refuses share changes on per-unit items and raw claim sets on shared items", async () => {
    const room = await openRoom(PIZZA);
    expect(await expectRpcError(shareCall(host.client, room, null, room.hostParticipantId, true))).toBe(
      "invalid_operation",
    );
    await switchMode(room, "shared");
    expect(
      await expectRpcError(
        host.client.rpc("set_assignment_room_item_claims", {
          p_room_id: room.roomId,
          p_item_id: itemId(room),
          p_expected_item_revision: itemRevision(room),
          p_claims: [{ participantId: room.hostParticipantId, ticks: 120_000 }],
        }),
      ),
    ).toBe("invalid_operation");
  });

  it("keeps per-unit claims through a switch to shared and back", async () => {
    const room = await openRoom(PIZZA);
    const bia = await room.join(anon, "Bia");
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 30_000 },
      { participantId: bia.participantId, ticks: 10_000 },
    ]);
    await switchMode(room, "shared");
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 60_000, [bia.participantId]: 60_000 });
    await switchMode(room, "per_unit");
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 60_000, [bia.participantId]: 60_000 });
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 90_000 },
      { participantId: bia.participantId, ticks: 30_000 },
    ]);
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 90_000, [bia.participantId]: 30_000 });
  });

  it("checks the item revision on split-mode changes", async () => {
    const room = await openRoom(PIZZA);
    await expectBump(room, () => switchMode(room, "shared"));
    expect(ticksOf(room)).toEqual({});
    const staleRevision = itemRevision(room) - 1;
    expect(
      await expectRpcError(
        host.client.rpc("set_assignment_room_item_split_mode", {
          p_room_id: room.roomId,
          p_item_id: itemId(room),
          p_expected_item_revision: staleRevision,
          p_split_mode: "per_unit",
        }),
      ),
    ).toBe("stale_version");
    const roomBefore = room.snapshot().revision;
    const itemBefore = itemRevision(room);
    await switchMode(room, "shared", staleRevision);
    expect(room.snapshot().revision).toBe(roomBefore);
    expect(itemRevision(room)).toBe(itemBefore);
    expect(
      await expectRpcError(
        host.client.rpc("set_assignment_room_item_split_mode", {
          p_room_id: room.roomId,
          p_item_id: itemId(room),
          p_expected_item_revision: itemRevision(room),
          p_split_mode: "custom",
        }),
      ),
    ).toBe("invalid_argument");
    await expectBump(room, () => switchMode(room, "per_unit"));
  });

  it("limits split-mode changes to the host", async () => {
    const room = await openRoom(PIZZA);
    await room.join(joiner.client, "Caio");
    const request = {
      p_room_id: room.roomId,
      p_item_id: itemId(room),
      p_expected_item_revision: itemRevision(room),
      p_split_mode: "shared",
    };
    expect(await expectRpcError(anon.rpc("set_assignment_room_item_split_mode", request))).toBe(
      "permission denied for function set_assignment_room_item_split_mode",
    );
    expect(await expectRpcError(joiner.client.rpc("set_assignment_room_item_split_mode", request))).toBe(
      "room_host_required",
    );
  });

  it("clears a guest's done flag only when that guest leaves", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    const caio = await room.join(anon, "Caio");
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    await setShare(anon, room, caio.memberToken, caio.participantId, true);
    await markDone(anon, room, bia.memberToken, true);
    await markDone(anon, room, caio.memberToken, true);
    await setShare(host.client, room, null, room.hostParticipantId, true);
    expect(participantOf(room, bia.participantId)).toMatchObject({ done: true });
    expect(participantOf(room, caio.participantId)).toMatchObject({ done: true });
    await setShare(anon, room, bia.memberToken, bia.participantId, false);
    expect(participantOf(room, bia.participantId)).toMatchObject({ done: false });
    expect(participantOf(room, caio.participantId)).toMatchObject({ done: true });
  });

  it("clears done only when the guest changes her own claim", async () => {
    const room = await openRoom(PIZZA);
    const bia = await room.join(anon, "Bia");
    await markDone(anon, room, bia.memberToken, true);
    await viewOf(
      room,
      host.client.rpc("set_assignment_room_claim", {
        p_room_id: room.roomId,
        p_item_id: itemId(room),
        p_member_token: null as never,
        p_participant_id: bia.participantId,
        p_expected_item_revision: itemRevision(room),
        p_ticks: 60_000,
      }),
    );
    expect(participantOf(room, bia.participantId)).toMatchObject({ done: true });
    await viewOf(
      room,
      anon.rpc("set_assignment_room_claim", {
        p_room_id: room.roomId,
        p_item_id: itemId(room),
        p_member_token: bia.memberToken,
        p_participant_id: bia.participantId,
        p_expected_item_revision: itemRevision(room),
        p_ticks: 30_000,
      }),
    );
    expect(participantOf(room, bia.participantId)).toMatchObject({ done: false });
    expect(ticksOf(room)).toEqual({ [bia.participantId]: 30_000 });
  });

  it("refuses guest share changes once the room is closed", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    await setShare(host.client, room, null, room.hostParticipantId, true);
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    await room.close();
    expect(await expectRpcError(shareCall(anon, room, bia.memberToken, bia.participantId, false))).toBe(
      "room_closed",
    );
    await setShare(host.client, room, null, bia.participantId, false);
    expect(ticksOf(room)).toEqual({ [room.hostParticipantId]: 120_000 });
  });

  it("refuses share changes once the room is cancelled", async () => {
    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    await viewOf(
      room,
      host.client.rpc("cancel_assignment_room", {
        p_room_id: room.roomId,
        p_expected_revision: room.snapshot().revision,
      }),
    );
    expect(await expectRpcError(shareCall(anon, room, bia.memberToken, bia.participantId, true))).toBe(
      "invalid_token",
    );
    expect(await expectRpcError(shareCall(host.client, room, null, room.hostParticipantId, true))).toBe(
      "room_cancelled",
    );
  });

  it("refuses to close an empty shared item and finalizes one split between two members", async () => {
    const empty = await openRoom(PIZZA);
    await switchMode(empty, "shared");
    expect(
      await expectRpcError(
        host.client.rpc("close_assignment_room", {
          p_room_id: empty.roomId,
          p_expected_revision: empty.snapshot().revision,
        }),
      ),
    ).toBe("room_incomplete");

    const room = await openRoom(PIZZA);
    await switchMode(room, "shared");
    const bia = await room.join(anon, "Bia");
    await setShare(host.client, room, null, room.hostParticipantId, true);
    await setShare(anon, room, bia.memberToken, bia.participantId, true);
    const closed = await room.close();
    const prepared = await host.prepareRoomFinalize({
      view: closed,
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 4_000 }],
    });
    expect(prepared.payload.itemAssignments).toEqual([
      { itemIndex: 0, participantIndex: 0, amountCents: 2_000 },
      { itemIndex: 0, participantIndex: 1, amountCents: 2_000 },
    ]);
    const { room: finalized } = await prepared.send();
    expect(finalized.room.status).toBe("finalized");
  });
});
