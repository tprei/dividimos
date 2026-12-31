import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { anonymousVisitor, createE2eeActor, createTestUser, queryRows, withPg } from "@/test/integration-helpers";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { actorRpcVoid } from "@/test/e2ee-actor-rpc";
import { hostPays, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import {
  closeRoomCall,
  itemClaimsCall,
  joinWithOwnSlot,
  randomJoinToken,
  removeParticipantCall,
  sealedRoomView,
} from "@/test/room-rpc";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { sealRoomDraft, type RoomItemV1, type RoomPersonV1 } from "@/rooms/infrastructure/room-draft-format";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import type { CreateRoomInput } from "@/rooms/domain/room";
import { keyedRoomArgs } from "@/rooms/infrastructure/room-write-args";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";

const HEADER = {
  title: "Conta compartilhada",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

const ITEMS: CreateRoomInput["items"] = [
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
];

interface OpenRoom {
  actor: E2eeActor;
  roomId: string;
  joinToken: string;
  roomKey: Uint8Array;
  itemId: string;
}

function roomInput(
  groupTarget: CreateRoomInput["groupTarget"],
  participants: CreateRoomInput["participants"],
): CreateRoomInput {
  return { groupTarget, header: HEADER, items: ITEMS, participants };
}

async function openRoom(actor: E2eeActor, input: CreateRoomInput, shared: boolean): Promise<OpenRoom> {
  const prepared = await prepareActorKeyedRoom(actor, input);
  const { view } = await prepared.send();
  const item = view.room.items[0];
  if (shared) {
    actorRpcVoid(
      await actor.client.rpc("set_assignment_room_item_split_mode", {
        p_room_id: prepared.roomId,
        p_item_id: item.id,
        p_expected_item_revision: item.revision,
        p_split_mode: "shared",
      }),
    );
  }
  return {
    actor,
    roomId: prepared.roomId,
    joinToken: prepared.joinToken,
    roomKey: prepared.roomKey,
    itemId: item.id,
  };
}

async function openRoomWithItemId(actor: E2eeActor, input: CreateRoomInput, itemId: string): Promise<OpenRoom> {
  const roomId = crypto.randomUUID();
  const joinToken = randomJoinToken();
  const { roomKey, ownerKeyCt, groupRoomKey } = await actor.sealRoomKey({
    roomId,
    groupId: input.groupTarget.kind === "existing" ? input.groupTarget.groupId : undefined,
  });
  const draft = await sealRoomDraft({
    roomId,
    key: await importAeadKey(roomKey),
    header: {
      v: 1,
      title: input.header.title,
      occurredOn: input.header.occurredOn,
      serviceFeeBasisPoints: input.header.serviceFeeBasisPoints,
      fixedFeeCents: input.header.fixedFeeCents,
      newGroupName: input.groupTarget.kind === "new" ? input.groupTarget.name : null,
    },
    items: input.items.map((item, ordinal): RoomItemV1 & { id: string; ordinal: number } => ({
      v: 1,
      id: itemId,
      ordinal,
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      icon: null,
    })),
    people: input.participants.map((participant): RoomPersonV1 & { id: string } => ({
      v: 1,
      id: participant.id,
      displayName: participant.displayName,
      avatarUrl: null,
    })),
  });
  const wire = await sealedRoomView(
    actor.client.rpc(
      "create_assignment_room",
      keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupRoomKey, draft }),
    ),
  );
  const view = await openSealedRoomView(wire, await importAeadKey(roomKey));
  const item = view.room.items[0];
  actorRpcVoid(
    await actor.client.rpc("set_assignment_room_item_split_mode", {
      p_room_id: roomId,
      p_item_id: item.id,
      p_expected_item_revision: item.revision,
      p_split_mode: "shared",
    }),
  );
  return { actor, roomId, joinToken, roomKey, itemId: item.id };
}

function joinGuest(room: OpenRoom, displayName: string): Promise<string> {
  return joinWithOwnSlot(anonymousVisitor(), room, displayName);
}

function setShareMember(room: OpenRoom, participantId: string, member: boolean): Promise<SealedRoomView> {
  return sealedRoomView(
    room.actor.client.rpc("set_assignment_room_share_member", {
      p_room_id: room.roomId,
      p_member_token: null as never,
      p_item_id: room.itemId,
      p_participant_id: participantId,
      p_member: member,
    }),
  );
}

function removeParticipant(room: OpenRoom, participantId: string, expectedRevision: number): Promise<SealedRoomView> {
  return sealedRoomView(
    removeParticipantCall(room.actor.client, room.roomId, {
      participantId,
      revision: expectedRevision,
      joinToken: room.joinToken,
    }),
  );
}

async function storedClaims(itemId: string): Promise<Record<string, number>> {
  const rows = await queryRows<{ participant_id: string; ticks: number }>(
    "SELECT participant_id, ticks::float8 AS ticks FROM public.assignment_room_claims WHERE item_id = $1",
    [itemId],
  );
  return Object.fromEntries(rows.map((row) => [row.participant_id, row.ticks]));
}

async function storedItemRevision(itemId: string): Promise<number> {
  const rows = await queryRows<{ revision: number }>(
    "SELECT revision::float8 AS revision FROM public.assignment_room_items WHERE id = $1",
    [itemId],
  );
  return rows[0].revision;
}

async function storedItemRevisionIn(roomId: string, itemId: string): Promise<number> {
  const rows = await queryRows<{ revision: number }>(
    "SELECT revision::float8 AS revision FROM public.assignment_room_items WHERE room_id = $1 AND id = $2",
    [roomId, itemId],
  );
  return rows[0].revision;
}

async function deleteAccount(userId: string): Promise<void> {
  await withPg((db) => db.query("SELECT public.delete_account($1)", [userId]));
}

describe.skipIf(!isIntegrationTestReady)("assignment room removal rebalances shared items", () => {
  it("gives a removed member's share of a shared item to the remaining members", async () => {
    const host = await createTestUser();
    const actor = await createE2eeActor(host);
    const hostSeat = crypto.randomUUID();
    const room = await openRoom(
      actor,
      roomInput({ kind: "new", name: "Jantar" }, [{ id: hostSeat, displayName: "Ana", userId: host.id }]),
      true,
    );
    const bia = await joinGuest(room, "Bia");
    const caio = await joinGuest(room, "Caio");
    await setShareMember(room, hostSeat, true);
    await setShareMember(room, bia, true);
    const threeMembers = await setShareMember(room, caio, true);
    expect(await storedClaims(room.itemId)).toEqual({
      [hostSeat]: 40_000,
      [bia]: 40_000,
      [caio]: 40_000,
    });
    const revisionBefore = await storedItemRevision(room.itemId);
    const removed = await removeParticipant(room, bia, threeMembers.room.revision);
    expect(await storedClaims(room.itemId)).toEqual({ [hostSeat]: 60_000, [caio]: 60_000 });
    expect(await storedItemRevision(room.itemId)).toBe(revisionBefore + 1);
    expect(removed.room.revision).toBe(threeMembers.room.revision + 1);
  });

  it("leaves a shared item unclaimed when its only member is removed", async () => {
    const host = await createTestUser();
    const actor = await createE2eeActor(host);
    const hostSeat = crypto.randomUUID();
    const room = await openRoom(
      actor,
      roomInput({ kind: "new", name: "Jantar" }, [{ id: hostSeat, displayName: "Ana", userId: host.id }]),
      true,
    );
    const bia = await joinGuest(room, "Bia");
    const solo = await setShareMember(room, bia, true);
    expect(await storedClaims(room.itemId)).toEqual({ [bia]: 120_000 });
    const revisionBefore = await storedItemRevision(room.itemId);
    await removeParticipant(room, bia, solo.room.revision);
    expect(await storedClaims(room.itemId)).toEqual({});
    expect(await storedItemRevision(room.itemId)).toBe(revisionBefore + 1);
  });

  it("leaves per-unit claims untouched when a member is removed", async () => {
    const host = await createTestUser();
    const actor = await createE2eeActor(host);
    const hostSeat = crypto.randomUUID();
    const room = await openRoom(
      actor,
      roomInput({ kind: "new", name: "Jantar" }, [{ id: hostSeat, displayName: "Ana", userId: host.id }]),
      false,
    );
    const bia = await joinGuest(room, "Bia");
    const itemRevision = await storedItemRevision(room.itemId);
    const claimed = await sealedRoomView(
      itemClaimsCall(room.actor.client, room.roomId, { id: room.itemId, revision: itemRevision }, [
        { participantId: hostSeat, ticks: 60_000 },
        { participantId: bia, ticks: 60_000 },
      ]),
    );
    expect(await storedClaims(room.itemId)).toEqual({ [hostSeat]: 60_000, [bia]: 60_000 });
    const revisionBefore = await storedItemRevision(room.itemId);
    const removed = await removeParticipant(room, bia, claimed.room.revision);
    expect(await storedClaims(room.itemId)).toEqual({ [hostSeat]: 60_000 });
    expect(await storedItemRevision(room.itemId)).toBe(revisionBefore);
    expect(removed.room.revision).toBe(claimed.room.revision + 1);
  });

  it("redistributes a shared item when a group member's account is deleted", async () => {
    const host = await createTestUser();
    const other = await createTestUser();
    const actor = await createE2eeActor(host);
    const groupId = await createKeyedGroup({ owner: host, accepted: [other] });
    const hostSeat = crypto.randomUUID();
    const otherSeat = crypto.randomUUID();
    const room = await openRoom(
      actor,
      roomInput({ kind: "existing", groupId }, [
        { id: hostSeat, displayName: "Ana", userId: host.id },
        { id: otherSeat, displayName: "Bruno", userId: other.id },
      ]),
      true,
    );
    const caio = await joinGuest(room, "Caio");
    await setShareMember(room, hostSeat, true);
    await setShareMember(room, otherSeat, true);
    await setShareMember(room, caio, true);
    expect(await storedClaims(room.itemId)).toEqual({
      [hostSeat]: 40_000,
      [otherSeat]: 40_000,
      [caio]: 40_000,
    });
    const revisionBefore = await storedItemRevision(room.itemId);
    await deleteAccount(other.id);
    expect(await storedClaims(room.itemId)).toEqual({ [hostSeat]: 60_000, [caio]: 60_000 });
    expect(await storedItemRevision(room.itemId)).toBe(revisionBefore + 1);
  });

  it("keeps a finalized room's shared claims when a member's account is deleted", async () => {
    const host = await createTestUser();
    const other = await createTestUser();
    const actor = await createE2eeActor(host);
    const groupId = await createKeyedGroup({ owner: host, accepted: [other] });
    const hostSeat = crypto.randomUUID();
    const otherSeat = crypto.randomUUID();
    const room = await openRoom(
      actor,
      roomInput({ kind: "existing", groupId }, [
        { id: hostSeat, displayName: "Ana", userId: host.id },
        { id: otherSeat, displayName: "Bruno", userId: other.id },
      ]),
      true,
    );
    await setShareMember(room, hostSeat, true);
    const both = await setShareMember(room, otherSeat, true);
    expect(await storedClaims(room.itemId)).toEqual({
      [hostSeat]: 60_000,
      [otherSeat]: 60_000,
    });
    const closedWire = await sealedRoomView(closeRoomCall(actor.client, room.roomId, both.room.revision));
    const closed = await openSealedRoomView(closedWire, await importAeadKey(room.roomKey));
    if (closed.role !== "host") throw new Error("the host must see the closed room as host");
    const prepared = await actor.prepareRoomFinalize(hostPays(room, closed, 4_000));
    await prepared.send();
    const revisionBefore = await storedItemRevision(room.itemId);
    await deleteAccount(other.id);
    expect(await storedClaims(room.itemId)).toEqual({
      [hostSeat]: 60_000,
      [otherSeat]: 60_000,
    });
    expect(await storedItemRevision(room.itemId)).toBe(revisionBefore);
  });

  it("does not bump another room's item that shares the removed member's item id", async () => {
    const host = await createTestUser();
    const actor = await createE2eeActor(host);
    const sharedItemId = crypto.randomUUID();
    const hostSeatA = crypto.randomUUID();
    const hostSeatB = crypto.randomUUID();
    const roomA = await openRoomWithItemId(
      actor,
      roomInput({ kind: "new", name: "Jantar" }, [{ id: hostSeatA, displayName: "Ana", userId: host.id }]),
      sharedItemId,
    );
    const roomB = await openRoomWithItemId(
      actor,
      roomInput({ kind: "new", name: "Almoço" }, [{ id: hostSeatB, displayName: "Ana", userId: host.id }]),
      sharedItemId,
    );
    const bia = await joinGuest(roomA, "Bia");
    const caio = await joinGuest(roomB, "Caio");
    await setShareMember(roomA, hostSeatA, true);
    const sharedA = await setShareMember(roomA, bia, true);
    await setShareMember(roomB, hostSeatB, true);
    await setShareMember(roomB, caio, true);
    const revisionA = await storedItemRevisionIn(roomA.roomId, sharedItemId);
    const revisionB = await storedItemRevisionIn(roomB.roomId, sharedItemId);
    await removeParticipant(roomA, bia, sharedA.room.revision);
    expect(await storedItemRevisionIn(roomA.roomId, sharedItemId)).toBe(revisionA + 1);
    expect(await storedItemRevisionIn(roomB.roomId, sharedItemId)).toBe(revisionB);
  });
});
