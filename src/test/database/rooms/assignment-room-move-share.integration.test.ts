import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import type { RoomSnapshot } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { type ActorRoom, type ActorRoomSlot, anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers, expectRpcError } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type Client = SupabaseClient<Database>;

const WHOLE = 120_000;
const UNKNOWN_TOKEN = `armm1_${"A".repeat(43)}`;

let host: E2eeActor;
let outsider: E2eeActor;
let anon: Client;

/** Three beers opened unit by unit, with Bia on the first and the host on whatever the test puts them on. */
async function beers() {
  const room = await openActorRoom(host, {
    hostName: "Ana",
    groupTarget: { kind: "new", name: "Bar" },
    header: { title: "Bar", occurredOn: "2026-12-30", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
    items: ["1", "2", "3"].map((unit) => ({
      description: `Chopp ${unit}`,
      quantityMilliunits: 1_000,
      unitPriceCents: 1_200,
      totalPriceCents: 1_200,
      splitMode: "shared",
    })),
  });
  const bia = await room.join(anon, "Bia");
  const units = room.snapshot().items.map(({ id }) => id);
  return { room, bia, units };
}

async function take(client: Client, room: ActorRoom, token: string | null, itemId: string, participantId: string) {
  actorRpcValue(
    await client.rpc("set_assignment_room_share_member", {
      p_room_id: room.roomId,
      p_item_id: itemId,
      p_member_token: token as never,
      p_participant_id: participantId,
      p_member: true,
    }),
    decodeSealedRoomView,
  );
}

function move(client: Client, room: ActorRoom, token: string | null, units: [string, string], participantId: string) {
  return client.rpc("move_assignment_room_share_member", {
    p_room_id: room.roomId,
    p_member_token: token as never,
    p_from_item_id: units[0],
    p_to_item_id: units[1],
    p_participant_id: participantId,
  });
}

async function current(room: ActorRoom): Promise<RoomSnapshot> {
  const wire = actorRpcValue(
    await host.client.rpc("get_assignment_room", {
      p_room_id: room.roomId,
      p_member_token: null as never,
    }),
    decodeSealedRoomView,
  );
  return (await openSealedRoomView(wire, await importAeadKey(room.roomKey))).room;
}

/** Who holds how much of each unit, by the order the units have in the room. */
async function holders(room: ActorRoom) {
  const { items, claims } = await current(room);
  return items.map(({ id }) =>
    Object.fromEntries(
      claims.filter(({ itemId }) => itemId === id).map(({ participantId, ticks }) => [participantId, ticks]),
    ),
  );
}

describe.skipIf(!isIntegrationTestReady)("moving to a free unit of a shared line", () => {
  beforeAll(async () => {
    const [hostUser, outsiderUser] = await createTestUsers(2);
    [host, outsider] = await Promise.all([createE2eeActor(hostUser), createE2eeActor(outsiderUser)]);
    anon = anonymousVisitor();
  });

  async function shareFirst(bia: ActorRoomSlot, room: ActorRoom, units: string[]) {
    await take(host.client, room, null, units[0], room.hostParticipantId);
    await take(anon, room, bia.memberToken, units[0], bia.participantId);
  }

  it("leaves one unit and takes the other in a single change", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    await anon.rpc("set_assignment_room_participant_done", {
      p_room_id: room.roomId,
      p_member_token: bia.memberToken,
      p_done: true,
    });
    const before = await current(room);

    expect((await move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId)).error).toBeNull();

    expect(await holders(room)).toEqual([{ [room.hostParticipantId]: WHOLE }, { [bia.participantId]: WHOLE }, {}]);
    const after = await current(room);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.items.map(({ revision }) => revision)).toEqual([
      before.items[0].revision + 1,
      before.items[1].revision + 1,
      before.items[2].revision,
    ]);
    expect(after.participants.find(({ id }) => id === bia.participantId)?.done).toBe(false);
  });

  it("changes nothing when the same move is sent again", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    const again = () => move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId);
    expect((await again()).error).toBeNull();
    await take(host.client, room, null, units[1], room.hostParticipantId);
    const { revision } = await current(room);

    expect((await again()).error).toBeNull();
    expect((await current(room)).revision).toBe(revision);
  });

  it("only leaves the old unit when the person already holds the new one too", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    await take(anon, room, bia.memberToken, units[1], bia.participantId);

    expect((await move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId)).error).toBeNull();
    expect(await holders(room)).toEqual([{ [room.hostParticipantId]: WHOLE }, { [bia.participantId]: WHOLE }, {}]);
  });

  it("leaves the person where they were when someone else is on the new unit", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    await take(host.client, room, null, units[1], room.hostParticipantId);
    const before = await holders(room);

    expect(await expectRpcError(move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId))).toBe(
      "item_unavailable",
    );
    expect(await holders(room)).toEqual(before);
  });

  it("refuses a move from a unit the person has left meanwhile", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    expect((await move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId)).error).toBeNull();

    expect(await expectRpcError(move(anon, room, bia.memberToken, [units[0], units[2]], bia.participantId))).toBe(
      "stale_version",
    );
    expect(await holders(room)).toEqual([{ [room.hostParticipantId]: WHOLE }, { [bia.participantId]: WHOLE }, {}]);
  });

  it("is refused whole to a guest once the host closed the room, and still open to the host", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    for (const unit of [units[1], units[2]]) await take(host.client, room, null, unit, room.hostParticipantId);
    const { revision } = await current(room);
    expect(
      (await host.client.rpc("close_assignment_room", { p_room_id: room.roomId, p_expected_revision: revision })).error,
    ).toBeNull();
    const before = await holders(room);

    expect(await expectRpcError(move(anon, room, bia.memberToken, [units[0], units[1]], bia.participantId))).toBe(
      "room_closed",
    );
    expect(await holders(room)).toEqual(before);
    expect(await expectRpcError(move(host.client, room, null, [units[0], units[1]], bia.participantId))).toBe(
      "item_unavailable",
    );
  });

  it("moves only the caller's own seat, unless the caller is the host", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    const free: [string, string] = [units[0], units[1]];

    expect(await expectRpcError(move(anon, room, bia.memberToken, free, room.hostParticipantId))).toBe("not_a_member");
    expect(await expectRpcError(move(anon, room, UNKNOWN_TOKEN, free, bia.participantId))).toBe("invalid_token");
    expect(await expectRpcError(move(anon, room, "armm1_short", free, bia.participantId))).toBe("invalid_token");
    expect(await expectRpcError(move(anon, room, null, free, bia.participantId))).toBe("unauthenticated");
    expect(await expectRpcError(move(outsider.client, room, null, free, bia.participantId))).toBe("room_host_required");
    expect(await expectRpcError(move(host.client, room, null, free, crypto.randomUUID()))).toBe("not_a_member");
    expect((await move(host.client, room, null, free, bia.participantId)).error).toBeNull();
    expect(await holders(room)).toEqual([{ [room.hostParticipantId]: WHOLE }, { [bia.participantId]: WHOLE }, {}]);
  });

  it("refuses units that do not exist, are the same, or are not shared", async () => {
    const { room, bia, units } = await beers();
    await shareFirst(bia, room, units);
    const to = (unit: string) => expectRpcError(move(anon, room, bia.memberToken, [units[0], unit], bia.participantId));

    expect(await to(crypto.randomUUID())).toBe("item_unavailable");
    expect(await to(units[0])).toBe("invalid_argument");
    const { items } = await current(room);
    const uneven = await host.client.rpc("set_assignment_room_item_split_mode", {
      p_room_id: room.roomId,
      p_item_id: units[1],
      p_expected_item_revision: items[1].revision,
      p_split_mode: "per_unit",
    });
    expect(uneven.error).toBeNull();
    expect(await to(units[1])).toBe("invalid_operation");
  });

  it("gives the last free unit to one of two people who go for it together", async () => {
    const { room, bia, units } = await beers();
    const caio = await room.join(anon, "Caio");
    await take(host.client, room, null, units[2], room.hostParticipantId);
    for (const { memberToken, participantId } of [bia, caio])
      await take(anon, room, memberToken, units[0], participantId);
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    const goTo =
      ({ memberToken, participantId }: ActorRoomSlot) =>
      async () =>
        move(anon, room, memberToken, [units[0], units[1]], participantId);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from public.assignment_rooms where id = $1 for update",
        lockParams: [room.roomId],
        queryContains: ["move_assignment_room_share_member"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "move_assignment_room_share_member",
          first: goTo(bia),
          second: goTo(caio),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toMatchObject([
      { status: "fulfilled", value: { error: null } },
      { status: "fulfilled", value: { error: { message: "item_unavailable" } } },
    ]);
    expect(await holders(room)).toEqual([
      { [caio.participantId]: WHOLE },
      { [bia.participantId]: WHOLE },
      { [room.hostParticipantId]: WHOLE },
    ]);
  });
});
