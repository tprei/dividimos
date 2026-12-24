import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod/mini";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { anonymousVisitor, openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import type { AssignmentRoomView } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";

type Client = SupabaseClient<Database>;
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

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
const ITEM_CAPACITY_TICKS = 120_000;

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

async function prepareRoom(host: TestUser) {
  return prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget: { kind: "new", name: "Conta compartilhada" },
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
}

async function openHostRoom(host: TestUser) {
  return openActorRoom(await createE2eeActor(host), {
    hostName: host.name,
    groupTarget: { kind: "new", name: "Conta compartilhada" },
    header: HEADER,
    items: ITEMS,
  });
}

async function createRoom(client: Client, roomKey: Uint8Array, args: CreateArgs): Promise<AssignmentRoomView> {
  const wire = actorRpcValue(await client.rpc("create_assignment_room", args), decodeSealedRoomView);
  return openSealedRoomView(wire, await importAeadKey(roomKey));
}

async function storedSplitModes(roomId: string): Promise<string[]> {
  return withPg(async (db) => {
    const { rows } = await db.query<{ split_mode: string }>(
      "SELECT split_mode FROM public.assignment_room_items WHERE room_id = $1 ORDER BY ordinal",
      [roomId],
    );
    return rows.map((row) => row.split_mode);
  });
}

async function setItemShared(roomId: string, itemId: string): Promise<void> {
  await withPg((db) =>
    db.query("UPDATE public.assignment_room_items SET split_mode = 'shared' WHERE room_id = $1 AND id = $2", [
      roomId,
      itemId,
    ]),
  );
}

async function seedPlaceholderClaims(roomId: string, itemId: string): Promise<void> {
  await withPg((db) =>
    db.query(
      "INSERT INTO public.assignment_room_claims (room_id, item_id, participant_id, ticks) SELECT p.room_id, $2::uuid, p.id, 1 FROM public.assignment_room_participants p WHERE p.room_id = $1",
      [roomId, itemId],
    ),
  );
}

async function rebalanceShared(roomId: string, itemId: string): Promise<void> {
  await withPg((db) => db.query("SELECT public.rebalance_assignment_room_shared_item($1, $2)", [roomId, itemId]));
}

async function claimsInOrder(roomId: string, itemId: string): Promise<{ participantId: string; ticks: number }[]> {
  return withPg(async (db) => {
    const { rows } = await db.query<{ participant_id: string; ticks: string }>(
      "SELECT c.participant_id, c.ticks FROM public.assignment_room_claims c JOIN public.assignment_room_participants p ON p.room_id = c.room_id AND p.id = c.participant_id WHERE c.room_id = $1 AND c.item_id = $2 ORDER BY p.ordinal",
      [roomId, itemId],
    );
    return rows.map((row) => ({ participantId: row.participant_id, ticks: Number(row.ticks) }));
  });
}

describe.skipIf(!isIntegrationTestReady)("assignment room split modes", () => {
  let host: TestUser;
  let hostClient: Client;

  beforeAll(async () => {
    [host] = await createTestUsers(1);
    hostClient = authenticateAs(host);
  });

  it("defaults every item to per_unit when splitMode is omitted", async () => {
    const prepared = await prepareRoom(host);
    const view = await createRoom(hostClient, prepared.roomKey, prepared.args);
    expect(view.room.items.map((item) => item.splitMode)).toEqual(["per_unit", "per_unit"]);
    expect(await storedSplitModes(prepared.roomId)).toEqual(["per_unit", "per_unit"]);
  });

  it("stores and returns a shared item beside a per_unit item", async () => {
    const prepared = await prepareRoom(host);
    const view = await createRoom(hostClient, prepared.roomKey, withItemSplitMode(prepared.args, 0, "shared"));
    expect(view.room.items.map((item) => item.splitMode)).toEqual(["shared", "per_unit"]);
    expect(await storedSplitModes(prepared.roomId)).toEqual(["shared", "per_unit"]);
  });

  it("rejects a split mode other than per_unit or shared", async () => {
    const prepared = await prepareRoom(host);
    const message = await expectRpcError(
      hostClient.rpc("create_assignment_room", withItemSplitMode(prepared.args, 0, "custom")),
    );
    expect(message).toBe("invalid_argument");
  });

  it("replays the stored split mode rather than the requested one", async () => {
    const prepared = await prepareRoom(host);
    const args = withItemSplitMode(prepared.args, 0, "shared");
    await createRoom(hostClient, prepared.roomKey, args);
    await withPg((db) =>
      db.query("UPDATE public.assignment_room_items SET split_mode = 'per_unit' WHERE room_id = $1 AND ordinal = 0", [
        prepared.roomId,
      ]),
    );
    const replayed = await createRoom(hostClient, prepared.roomKey, args);
    expect(replayed.room.items.map((item) => item.splitMode)).toEqual(["per_unit", "per_unit"]);
  });

  it("starts the host and every joiner not done", async () => {
    const room = await openHostRoom(host);
    const joined = await room.join(anonymousVisitor(), "Bia");
    expect(room.snapshot().participants.map((participant) => [participant.id, participant.done])).toEqual([
      [room.hostParticipantId, false],
      [joined.participantId, false],
    ]);
  });

  it("splits a shared item over seven members, the first by ordinal taking the remainder", async () => {
    const room = await openHostRoom(host);
    const itemId = room.snapshot().items[0].id;
    const joinedIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const slot = await room.join(anonymousVisitor(), `Pessoa ${i + 1}`);
      joinedIds.push(slot.participantId);
    }
    await setItemShared(room.roomId, itemId);
    await seedPlaceholderClaims(room.roomId, itemId);
    await rebalanceShared(room.roomId, itemId);
    const claims = await claimsInOrder(room.roomId, itemId);
    expect(claims.map((claim) => claim.participantId)).toEqual([room.hostParticipantId, ...joinedIds]);
    expect(claims.map((claim) => claim.ticks)).toEqual([
      17_143, 17_143, 17_143, 17_143, 17_143, 17_143, 17_142,
    ]);
    expect(claims.reduce((sum, claim) => sum + claim.ticks, 0)).toBe(ITEM_CAPACITY_TICKS);
  });

  it("leaves a removed participant out of the split and keeps their claim", async () => {
    const room = await openHostRoom(host);
    const itemId = room.snapshot().items[0].id;
    const bia = await room.join(anonymousVisitor(), "Bia");
    const caio = await room.join(anonymousVisitor(), "Caio");
    await setItemShared(room.roomId, itemId);
    await seedPlaceholderClaims(room.roomId, itemId);
    await withPg((db) =>
      db.query("UPDATE public.assignment_room_participants SET removed_at = now() WHERE room_id = $1 AND id = $2", [
        room.roomId,
        bia.participantId,
      ]),
    );
    await rebalanceShared(room.roomId, itemId);
    expect(await claimsInOrder(room.roomId, itemId)).toEqual([
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: bia.participantId, ticks: 1 },
      { participantId: caio.participantId, ticks: 60_000 },
    ]);
  });

  it("leaves a shared item without claims unclaimed", async () => {
    const room = await openHostRoom(host);
    const itemId = room.snapshot().items[0].id;
    await setItemShared(room.roomId, itemId);
    await rebalanceShared(room.roomId, itemId);
    expect(await claimsInOrder(room.roomId, itemId)).toEqual([]);
  });

  it("is callable only by service_role", async () => {
    const args = { p_room_id: crypto.randomUUID(), p_item_id: crypto.randomUUID() };
    expect(await expectRpcError(anonymousVisitor().rpc("rebalance_assignment_room_shared_item", args))).toMatch(
      /permission denied/,
    );
    expect(await expectRpcError(hostClient.rpc("rebalance_assignment_room_shared_item", args))).toMatch(
      /permission denied/,
    );
  });
});
