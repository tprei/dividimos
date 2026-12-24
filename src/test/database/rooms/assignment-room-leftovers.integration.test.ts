import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod/mini";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import {
  anonymousVisitor,
  openActorRoom,
  prepareActorKeyedRoom,
  type ActorRoom,
} from "@/test/e2ee-actor-room";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";
import type { AssignmentRoomView } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";

type Client = SupabaseClient<Database>;
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];
type RpcName = keyof Database["public"]["Functions"];

const HEADER = {
  title: "Conta compartilhada",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};
const ITEMS: CreateAssignmentRoomInput["items"] = [
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
  {
    description: "Molho grátis",
    quantityMilliunits: 1_000,
    unitPriceCents: 0,
    totalPriceCents: 0,
    splitMode: "per_unit",
  },
];
const CAPACITY_TICKS = 120_000;

const ItemPayload = z.object({
  id: z.string(),
  ordinal: z.number(),
  quantityMilliunits: z.number(),
  ct: z.string(),
});

function withItemSplitMode(args: CreateArgs, ordinal: number, splitMode: string): CreateArgs {
  const items = z.array(ItemPayload).parse(args.p_items);
  return {
    ...args,
    p_items: items.map((item) => (item.ordinal === ordinal ? { ...item, splitMode } : item)),
  };
}

function call(client: Client, name: RpcName, args: Record<string, unknown>) {
  return client.rpc(name, args as never);
}

async function roomView(
  client: Client,
  name: RpcName,
  args: Record<string, unknown>,
  roomKey: Uint8Array
): Promise<AssignmentRoomView> {
  const wire = actorRpcValue(await call(client, name, args), decodeSealedRoomView);
  return openSealedRoomView(wire, await importAeadKey(roomKey));
}

async function joinGuest(
  client: Client,
  args: CreateArgs,
  roomKey: Uint8Array,
  displayName: string
): Promise<{ participantId: string; memberToken: string }> {
  const participantId = crypto.randomUUID();
  const memberToken = `armm1_${toBase64Url(randomBytes(32))}`;
  const person = await sealRoomPerson({
    roomId: args.p_room_id,
    slotId: participantId,
    key: await importAeadKey(roomKey),
    person: { v: 1, displayName, avatarUrl: null },
  });
  await roomView(
    client,
    "join_assignment_room",
    {
      p_room_id: args.p_room_id,
      p_join_token: args.p_join_token,
      p_member_token: memberToken,
      p_participant_id: participantId,
      p_person_ct: toPgBytea(person),
    },
    roomKey
  );
  return { participantId, memberToken };
}

function leftoverArgs(
  roomId: string,
  items: ReadonlyArray<{ id: string; revision: number }>,
  participantIds: readonly string[]
): Record<string, unknown> {
  return {
    p_room_id: roomId,
    p_items: items.map((item) => ({ itemId: item.id, expectedItemRevision: item.revision })),
    p_participant_ids: participantIds,
  };
}

function markDone(
  client: Client,
  room: ActorRoom,
  memberToken: string,
  done: boolean
): Promise<AssignmentRoomView> {
  return roomView(
    client,
    "set_assignment_room_participant_done",
    { p_room_id: room.roomId, p_member_token: memberToken, p_done: done },
    room.roomKey
  );
}

function readHostRoom(client: Client, roomId: string, roomKey: Uint8Array): Promise<AssignmentRoomView> {
  return roomView(client, "get_assignment_room", { p_room_id: roomId, p_member_token: null }, roomKey);
}

function ticksOf(claims: AssignmentRoomView["room"]["claims"], itemId: string): number {
  return claims
    .filter((claim) => claim.itemId === itemId)
    .reduce((sum, claim) => sum + claim.ticks, 0);
}

function participantById(view: AssignmentRoomView, participantId: string) {
  return view.room.participants.find((participant) => participant.id === participantId);
}

describe.skipIf(!isIntegrationTestReady)("assignment room leftovers and done", () => {
  let host: TestUser;
  let hostClient: Client;

  beforeAll(async () => {
    [host] = await createTestUsers(1);
    hostClient = authenticateAs(host);
  });

  async function openRoom(): Promise<ActorRoom> {
    return openActorRoom(await createE2eeActor(host), {
      hostName: host.name,
      groupTarget: { kind: "new", name: "Conta compartilhada" },
      header: HEADER,
      items: ITEMS,
    });
  }

  async function prepareRoom(): Promise<{ args: CreateArgs; roomKey: Uint8Array }> {
    const prepared = await prepareActorKeyedRoom(await createE2eeActor(host), {
      groupTarget: { kind: "new", name: "Conta compartilhada" },
      header: HEADER,
      items: ITEMS,
      participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
    });
    return { args: prepared.args, roomKey: prepared.roomKey };
  }

  it("splits leftovers per unit in ordinal order and adds them to existing ticks", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    const bia = await room.join(anonymousVisitor(), "Bia");
    await room.claim(0, [{ participantId: hostId, ticks: 20_000 }]);
    await room.claim(1, [{ participantId: bia.participantId, ticks: 50_002 }]);
    const [itemA, itemB] = room.snapshot().items;
    const seats = [hostId, ana.participantId, bia.participantId];

    expect(splitTicksEvenly(100_000, seats)).toEqual([
      { participantId: hostId, ticks: 33_334 },
      { participantId: ana.participantId, ticks: 33_333 },
      { participantId: bia.participantId, ticks: 33_333 },
    ]);
    expect(splitTicksEvenly(69_998, seats)).toEqual([
      { participantId: hostId, ticks: 23_333 },
      { participantId: ana.participantId, ticks: 23_333 },
      { participantId: bia.participantId, ticks: 23_332 },
    ]);

    const split = await roomView(
      hostClient,
      "split_assignment_room_leftovers",
      leftoverArgs(room.roomId, [itemA, itemB], [bia.participantId, hostId, ana.participantId]),
      room.roomKey
    );

    expect(split.room.claims).toHaveLength(6);
    expect(split.room.claims).toEqual(
      expect.arrayContaining([
        { itemId: itemA.id, participantId: hostId, ticks: 53_334 },
        { itemId: itemA.id, participantId: ana.participantId, ticks: 33_333 },
        { itemId: itemA.id, participantId: bia.participantId, ticks: 33_333 },
        { itemId: itemB.id, participantId: hostId, ticks: 23_333 },
        { itemId: itemB.id, participantId: ana.participantId, ticks: 23_333 },
        { itemId: itemB.id, participantId: bia.participantId, ticks: 73_334 },
      ])
    );
    expect(ticksOf(split.room.claims, itemA.id)).toBe(CAPACITY_TICKS);
    expect(ticksOf(split.room.claims, itemB.id)).toBe(CAPACITY_TICKS);
  });

  it("gives a memberless shared item evenly to the chosen participants only", async () => {
    const { args, roomKey } = await prepareRoom();
    const created = await roomView(
      hostClient,
      "create_assignment_room",
      withItemSplitMode(args, 0, "shared"),
      roomKey
    );
    const hostId = created.room.selfParticipantId;
    const [shared] = created.room.items;
    expect(created.room.items.map((item) => item.splitMode)).toEqual(["shared", "per_unit"]);
    expect(created.room.claims).toEqual([]);

    const ana = await joinGuest(anonymousVisitor(), args, roomKey, "Ana");
    const bia = await joinGuest(anonymousVisitor(), args, roomKey, "Bia");
    const split = await roomView(
      hostClient,
      "split_assignment_room_leftovers",
      leftoverArgs(args.p_room_id, [shared], [hostId, ana.participantId]),
      roomKey
    );

    expect(splitTicksEvenly(CAPACITY_TICKS, [hostId, ana.participantId])).toEqual([
      { participantId: hostId, ticks: 60_000 },
      { participantId: ana.participantId, ticks: 60_000 },
    ]);
    expect(split.room.claims).toHaveLength(2);
    expect(split.room.claims).toEqual(
      expect.arrayContaining([
        { itemId: shared.id, participantId: hostId, ticks: 60_000 },
        { itemId: shared.id, participantId: ana.participantId, ticks: 60_000 },
      ])
    );
    expect(split.room.claims.map((claim) => claim.participantId)).not.toContain(bia.participantId);
  });

  it("applies nothing when one item's expected revision is stale", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    const [itemA, itemB] = room.snapshot().items;
    await room.claim(1, [{ participantId: hostId, ticks: 1_000 }]);
    const before = room.snapshot();

    expect(
      await expectRpcError(
        call(
          hostClient,
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [itemA, itemB], [hostId, ana.participantId])
        )
      )
    ).toContain("stale_version");

    const after = await readHostRoom(hostClient, room.roomId, room.roomKey);
    expect(after.room.revision).toBe(before.revision);
    expect(after.room.items.map((item) => item.revision)).toEqual(
      before.items.map((item) => item.revision)
    );
    expect(after.room.claims).toEqual(before.claims);
  });

  it("rejects an item without leftover and applies nothing to the other item", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    await room.claim(0, [{ participantId: hostId, ticks: CAPACITY_TICKS }]);
    const before = room.snapshot();
    const [itemA, itemB] = before.items;

    expect(
      await expectRpcError(
        call(
          hostClient,
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [itemA, itemB], [hostId, ana.participantId])
        )
      )
    ).toContain("item_unavailable");

    const after = await readHostRoom(hostClient, room.roomId, room.roomKey);
    expect(after.room.revision).toBe(before.revision);
    expect(after.room.items.map((item) => item.revision)).toEqual(
      before.items.map((item) => item.revision)
    );
    expect(ticksOf(after.room.claims, itemA.id)).toBe(CAPACITY_TICKS);
    expect(ticksOf(after.room.claims, itemB.id)).toBe(0);
  });

  it("rejects a removed participant and a participant of another room", async () => {
    const room = await openRoom();
    const other = await openRoom();
    const hostId = room.hostParticipantId;
    const bia = await room.join(anonymousVisitor(), "Bia");
    actorRpcVoid(
      await call(hostClient, "remove_assignment_room_participant", {
        p_room_id: room.roomId,
        p_participant_id: bia.participantId,
        p_expected_revision: room.snapshot().revision,
        p_join_token: room.joinToken,
      })
    );
    const [itemA, itemB] = room.snapshot().items;

    expect(
      await expectRpcError(
        call(
          hostClient,
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [itemA, itemB], [hostId, bia.participantId])
        )
      )
    ).toContain("not_a_member");
    expect(
      await expectRpcError(
        call(
          hostClient,
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [itemA, itemB], [hostId, other.hostParticipantId])
        )
      )
    ).toContain("not_a_member");
  });

  it("rejects duplicate item ids and an empty participant list", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const [item] = room.snapshot().items;

    expect(
      await expectRpcError(
        call(
          hostClient,
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [item, item], [hostId])
        )
      )
    ).toContain("invalid_argument");
    expect(
      await expectRpcError(
        call(hostClient, "split_assignment_room_leftovers", leftoverArgs(room.roomId, [item], []))
      )
    ).toContain("invalid_argument");
  });

  it("requires the room host to split leftovers", async () => {
    const room = await openRoom();
    const [item] = room.snapshot().items;
    const [stranger] = await createTestUsers(1);

    expect(
      await expectRpcError(
        call(
          authenticateAs(stranger),
          "split_assignment_room_leftovers",
          leftoverArgs(room.roomId, [item], [room.hostParticipantId])
        )
      )
    ).toContain("room_host_required");
  });

  it("splits leftovers on a closed room", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    await room.claim(0, [{ participantId: hostId, ticks: CAPACITY_TICKS }]);
    await room.claim(1, [{ participantId: hostId, ticks: CAPACITY_TICKS }]);
    await room.close();
    await room.claim(0, [{ participantId: hostId, ticks: 90_000 }]);
    const [itemA] = room.snapshot().items;

    const split = await roomView(
      hostClient,
      "split_assignment_room_leftovers",
      leftoverArgs(room.roomId, [itemA], [hostId, ana.participantId]),
      room.roomKey
    );

    expect(split.room.status).toBe("closed");
    expect(splitTicksEvenly(30_000, [hostId, ana.participantId])).toEqual([
      { participantId: hostId, ticks: 15_000 },
      { participantId: ana.participantId, ticks: 15_000 },
    ]);
    expect(split.room.claims).toEqual(
      expect.arrayContaining([
        { itemId: itemA.id, participantId: hostId, ticks: 105_000 },
        { itemId: itemA.id, participantId: ana.participantId, ticks: 15_000 },
      ])
    );
    expect(ticksOf(split.room.claims, itemA.id)).toBe(CAPACITY_TICKS);
  });

  it("bumps each touched item revision and the room revision once", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    const before = room.snapshot();
    const [itemA, itemB] = before.items;

    const split = await roomView(
      hostClient,
      "split_assignment_room_leftovers",
      leftoverArgs(room.roomId, [itemA, itemB], [hostId, ana.participantId]),
      room.roomKey
    );

    expect(split.room.revision).toBe(before.revision + 1);
    expect(split.room.items.map((item) => item.revision)).toEqual([
      itemA.revision + 1,
      itemB.revision + 1,
    ]);
  });

  it("marks and unmarks a guest as done and bumps the room revision only on change", async () => {
    const room = await openRoom();
    const guest = anonymousVisitor();
    const ana = await room.join(guest, "Ana");
    const beforeRevision = room.snapshot().revision;

    const marked = await markDone(guest, room, ana.memberToken, true);
    expect(participantById(marked, ana.participantId)?.done).toBe(true);
    expect(marked.room.revision).toBe(beforeRevision + 1);

    const repeated = await markDone(guest, room, ana.memberToken, true);
    expect(participantById(repeated, ana.participantId)?.done).toBe(true);
    expect(repeated.room.revision).toBe(marked.room.revision);

    const unmarked = await markDone(guest, room, ana.memberToken, false);
    expect(participantById(unmarked, ana.participantId)?.done).toBe(false);
    expect(unmarked.room.revision).toBe(marked.room.revision + 1);
  });

  it("rejects a missing member token", async () => {
    const room = await openRoom();

    expect(
      await expectRpcError(
        call(anonymousVisitor(), "set_assignment_room_participant_done", {
          p_room_id: room.roomId,
          p_member_token: null,
          p_done: true,
        })
      )
    ).toContain("invalid_token");
  });

  it("rejects a done mark once the room is closed", async () => {
    const room = await openRoom();
    const hostId = room.hostParticipantId;
    const ana = await room.join(anonymousVisitor(), "Ana");
    await room.claim(0, [{ participantId: hostId, ticks: CAPACITY_TICKS }]);
    await room.claim(1, [{ participantId: hostId, ticks: CAPACITY_TICKS }]);
    await room.close();

    expect(
      await expectRpcError(
        call(anonymousVisitor(), "set_assignment_room_participant_done", {
          p_room_id: room.roomId,
          p_member_token: ana.memberToken,
          p_done: true,
        })
      )
    ).toContain("room_closed");
  });

  it("shows a guest's done mark in the host's view", async () => {
    const room = await openRoom();
    const guest = anonymousVisitor();
    const ana = await room.join(guest, "Ana");
    await markDone(guest, room, ana.memberToken, true);

    const hostView = await readHostRoom(hostClient, room.roomId, room.roomKey);

    expect(participantById(hostView, ana.participantId)?.done).toBe(true);
  });

  it("rejects marking the host's own seat done and leaves the room unchanged", async () => {
    const room = await openRoom();
    const hostSeat = await room.join(hostClient, host.name);
    expect(hostSeat.participantId).toBe(room.hostParticipantId);
    const before = await readHostRoom(hostClient, room.roomId, room.roomKey);

    expect(
      await expectRpcError(
        call(hostClient, "set_assignment_room_participant_done", {
          p_room_id: room.roomId,
          p_member_token: hostSeat.memberToken,
          p_done: true,
        })
      )
    ).toContain("invalid_operation");

    const after = await readHostRoom(hostClient, room.roomId, room.roomKey);
    expect(after.room.revision).toBe(before.room.revision);
    expect(participantById(after, room.hostParticipantId)?.done).toBe(false);
  });
});
