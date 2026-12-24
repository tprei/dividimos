import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import type {
  AssignmentGroupTarget,
} from "@/rooms/domain/room";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  type SealedOpenAssignmentRoom,
  decodeOpenAssignmentRooms,
} from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";

type Client = SupabaseClient<Database>;
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];
type SlotArgs = { p_participant_id: string; p_person_ct: string };

const HEADER = {
  title: "Conta do grupo",
  occurredOn: "2026-10-03",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
};
const ITEMS: CreateAssignmentRoomInput["items"] = [
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
];

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateArgs> {
  const { args } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget,
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  return args;
}

function existingTarget(groupId: string): AssignmentGroupTarget {
  return { kind: "existing", groupId };
}

async function rpc<T>(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<T> {
  const { data, error } = await client.rpc(name, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

async function rpcRoom(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<SealedRoomView> {
  return rpcDecoded(client, name, args as never, decodeSealedRoomView);
}

async function createRoom(client: Client, args: CreateArgs): Promise<SealedRoomView> {
  return rpcRoom(client, "create_assignment_room", args);
}

async function listMyRooms(client: Client): Promise<SealedOpenAssignmentRoom[]> {
  return rpcDecoded(
    client,
    "list_my_open_assignment_rooms",
    {},
    decodeOpenAssignmentRooms
  );
}

async function listGroupRooms(
  client: Client,
  groupId: string
): Promise<SealedOpenAssignmentRoom[]> {
  return rpcDecoded(
    client,
    "list_open_assignment_rooms",
    { p_group_id: groupId },
    decodeOpenAssignmentRooms
  );
}

async function roomKeyFor(user: TestUser, roomId: string): Promise<CryptoKey> {
  const actor = await createE2eeActor(user);
  const roomKey = await actor.openRoomKey(roomId);
  return importAeadKey(roomKey);
}

async function sealedSlot(roomId: string, displayName: string, key: CryptoKey): Promise<SlotArgs> {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key,
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { p_participant_id: participantId, p_person_ct: toPgBytea(person) };
}

async function enterRoom(
  client: Client,
  user: TestUser,
  roomId: string,
  token: string,
): Promise<SealedRoomView> {
  const slot = await sealedSlot(roomId, user.name, await roomKeyFor(user, roomId));
  return rpcRoom(client, "enter_group_assignment_room", {
    p_room_id: roomId,
    p_member_token: token,
    ...slot,
  });
}

async function closeRoom(
  client: Client,
  roomId: string,
  expectedRevision: number
): Promise<SealedRoomView> {
  return rpcRoom(client, "close_assignment_room", {
    p_room_id: roomId,
    p_expected_revision: expectedRevision,
  });
}

async function claimEveryItemAsHost(
  hostClient: Client,
  created: SealedRoomView,
): Promise<SealedRoomView> {
  let view = created;
  for (const item of created.room.items) {
    view = await rpcRoom(hostClient, "set_assignment_room_claim", {
      p_room_id: created.room.id,
      p_member_token: null,
      p_item_id: item.id,
      p_participant_id: created.room.selfParticipantId,
      p_expected_item_revision: item.revision,
      p_ticks: 120_000,
    });
  }
  return view;
}

async function finalizeRoom(
  host: TestUser,
  hostClient: Client,
  created: SealedRoomView,
): Promise<void> {
  const claimed = await claimEveryItemAsHost(hostClient, created);
  const closed = await closeRoom(hostClient, created.room.id, claimed.room.revision);
  const actor = await createE2eeActor(host);
  const roomKey = await actor.openRoomKey(created.room.id);
  const view = await openSealedRoomView(closed, await importAeadKey(roomKey));
  if (view.role !== "host") {
    throw new Error("expected a host view after closing the room");
  }
  const prepared = await actor.prepareRoomFinalize({
    view,
    roomKey,
    payers: [{ participantIndex: 0, amountCents: view.room.totalCents }],
  });
  await prepared.send();
}

function byNewestFirst(a: SealedOpenAssignmentRoom, b: SealedOpenAssignmentRoom): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

describe.skipIf(!isIntegrationTestReady)("my open assignment rooms", () => {
  let viewer: TestUser;
  let host: TestUser;
  let stranger: TestUser;
  let outsider: TestUser;
  let blockedHost: TestUser;
  let bystander: TestUser;
  let pendingMember: TestUser;
  let departingMember: TestUser;
  let viewerClient: Client;
  let hostClient: Client;
  let strangerClient: Client;
  let blockedHostClient: Client;
  let bystanderClient: Client;
  let departingClient: Client;
  let anonClient: Client;
  let groupA: string;
  let groupB: string;
  let groupC: string;
  let groupD: string;
  let groupE: string;
  let dmId: string;
  let roomOpen: string;
  let roomJoined: string;
  let roomRemoved: string;
  let roomCancelled: string;
  let roomFinalized: string;
  let roomOutsider: string;
  let roomDm: string;
  let roomBlocked: string;
  let roomE: string;
  let cappedRoomIds: string[];

  beforeAll(async () => {
    [viewer, host, stranger, outsider, blockedHost, bystander, pendingMember, departingMember] =
      await createTestUsers(8);
    viewerClient = authenticateAs(viewer);
    hostClient = authenticateAs(host);
    strangerClient = authenticateAs(stranger);
    blockedHostClient = authenticateAs(blockedHost);
    bystanderClient = authenticateAs(bystander);
    departingClient = authenticateAs(departingMember);
    anonClient = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );

    groupA = await createKeyedGroup({ owner: host, accepted: [viewer], name: "Grupo A" });
    groupB = await createKeyedGroup({ owner: stranger, accepted: [outsider], name: "Grupo B" });
    groupC = await createKeyedGroup({ owner: host, accepted: [viewer], name: "Grupo C" });
    groupD = await createKeyedGroup({
      owner: blockedHost,
      accepted: [viewer, bystander],
      name: "Grupo D",
    });
    groupE = await createKeyedGroup({
      owner: host,
      accepted: [viewer, departingMember],
      invited: [pendingMember],
      name: "Grupo E",
    });

    const dmAck = await rpcDecoded(
      hostClient,
      "get_or_create_dm",
      await dmArgs(host, viewer.id),
      decodeMutationAck
    );
    if (!dmAck.groupId) throw new Error("get_or_create_dm returned no groupId");
    dmId = dmAck.groupId;
    await acceptInvitation(viewer, dmId);

    const openCreated = await createRoom(hostClient, await roomArgs(host, existingTarget(groupA)));
    roomOpen = openCreated.room.id;
    const joinedCreated = await createRoom(
      hostClient,
      await roomArgs(host, existingTarget(groupA))
    );
    roomJoined = joinedCreated.room.id;
    await enterRoom(viewerClient, viewer, roomJoined, memberToken());

    const removedArgs = await roomArgs(host, existingTarget(groupA));
    const removedCreated = await createRoom(hostClient, removedArgs);
    roomRemoved = removedCreated.room.id;
    const entered = await enterRoom(viewerClient, viewer, roomRemoved, memberToken());
    await rpc(hostClient, "remove_assignment_room_participant", {
      p_room_id: roomRemoved,
      p_participant_id: entered.room.selfParticipantId,
      p_expected_revision: entered.room.revision,
      p_join_token: removedArgs.p_join_token,
    });

    const cancelledCreated = await createRoom(
      hostClient,
      await roomArgs(host, existingTarget(groupA))
    );
    roomCancelled = cancelledCreated.room.id;
    await rpc(hostClient, "cancel_assignment_room", {
      p_room_id: roomCancelled,
      p_expected_revision: cancelledCreated.room.revision,
    });

    const finalizedCreated = await createRoom(
      hostClient,
      await roomArgs(host, existingTarget(groupA))
    );
    roomFinalized = finalizedCreated.room.id;
    await finalizeRoom(host, hostClient, finalizedCreated);

    const outsiderCreated = await createRoom(
      strangerClient,
      await roomArgs(stranger, existingTarget(groupB))
    );
    roomOutsider = outsiderCreated.room.id;

    const dmCreated = await createRoom(hostClient, await roomArgs(host, existingTarget(dmId)));
    roomDm = dmCreated.room.id;

    const blockedCreated = await createRoom(
      blockedHostClient,
      await roomArgs(blockedHost, existingTarget(groupD))
    );
    roomBlocked = blockedCreated.room.id;
    const { error: blockError } = await blockedHostClient.rpc("block_user", {
      p_user_id: viewer.id,
    });
    if (blockError) throw new Error(blockError.message);

    const groupECreated = await createRoom(
      hostClient,
      await roomArgs(host, existingTarget(groupE))
    );
    roomE = groupECreated.room.id;

    cappedRoomIds = [];
    for (let i = 0; i < 21; i += 1) {
      const created = await createRoom(hostClient, await roomArgs(host, existingTarget(groupC)));
      cappedRoomIds.push(created.room.id);
    }
  });

  it("lists open rooms from groups and DMs with the caller's joined flag", async () => {
    const rooms = await listMyRooms(viewerClient);
    const [firstRoom] = rooms;

    expect(Object.keys(firstRoom ?? {}).sort()).toEqual([
      "claimers",
      "createdAt",
      "expenseId",
      "groupId",
      "headerCt",
      "host",
      "id",
      "itemCount",
      "joined",
      "ownedItemCount",
      "revision",
      "status",
      "summaryCt",
    ]);

    const knownRooms = rooms.filter(
      (room) =>
        room.id === roomOpen ||
        room.id === roomJoined ||
        room.id === roomDm ||
        room.id === roomOutsider ||
        room.id === roomBlocked
    );
    expect(knownRooms).toEqual([
      expect.objectContaining({ id: roomDm, groupId: dmId, joined: false }),
      expect.objectContaining({ id: roomJoined, groupId: groupA, joined: true }),
      expect.objectContaining({ id: roomOpen, groupId: groupA, joined: false }),
    ]);
    expect(rooms.some((room) => room.id === roomOutsider)).toBe(false);
    expect(rooms.some((room) => room.id === roomBlocked)).toBe(false);
    expect(rooms.some((room) => room.id === roomRemoved)).toBe(false);

    const ids = rooms.map((room) => room.id);
    expect(ids).toEqual([...rooms].sort(byNewestFirst).map((room) => room.id));
  });

  it("excludes finalized and cancelled rooms", async () => {
    const rooms = await listMyRooms(viewerClient);

    expect(rooms.some((room) => room.id === roomFinalized)).toBe(false);
    expect(rooms.some((room) => room.id === roomCancelled)).toBe(false);
  });

  it("skips rooms in groups the caller never joined, while members still see them", async () => {
    const viewerRooms = await listMyRooms(viewerClient);
    expect(viewerRooms.some((room) => room.id === roomOutsider)).toBe(false);

    const strangerRooms = await listMyRooms(strangerClient);
    expect(strangerRooms).toEqual([
      expect.objectContaining({ id: roomOutsider, groupId: groupB, joined: true }),
    ]);
  });

  it("matches list_open_assignment_rooms for one group, including removal exclusions", async () => {
    const mine = await listMyRooms(viewerClient);
    const perGroup = await listGroupRooms(viewerClient, groupA);

    expect(mine.filter((room) => room.groupId === groupA)).toEqual(perGroup);
    expect(perGroup.map((room) => room.id)).toEqual([roomJoined, roomOpen]);
  });

  it("hides a group's rooms from an invited member and from a member who left", async () => {
    const pendingRooms = await listMyRooms(authenticateAs(pendingMember));
    expect(pendingRooms.some((room) => room.id === roomE)).toBe(false);

    const departingBefore = await listMyRooms(departingClient);
    expect(departingBefore).toEqual([
      expect.objectContaining({ id: roomE, groupId: groupE, joined: false }),
    ]);

    await rpc(departingClient, "leave_group", { p_group_id: groupE });

    const departingAfter = await listMyRooms(departingClient);
    expect(departingAfter.some((room) => room.id === roomE)).toBe(false);
  });

  it("caps each group at the 20 newest rooms and keeps every other group", async () => {
    const mine = await listMyRooms(viewerClient);
    const perGroup = await listGroupRooms(viewerClient, groupC);
    const capped = mine.filter((room) => room.groupId === groupC);

    expect(cappedRoomIds).toHaveLength(21);
    expect(capped).toEqual(perGroup);
    expect(capped).toHaveLength(20);
    expect(capped.some((room) => room.id === cappedRoomIds[0])).toBe(false);
    expect(mine.some((room) => room.id === roomDm)).toBe(true);
  });

  it("hides a blocked host's room and agrees with the per-group list", async () => {
    const mine = await listMyRooms(viewerClient);
    const perGroup = await listGroupRooms(viewerClient, groupD);

    expect(mine.filter((room) => room.groupId === groupD)).toEqual(perGroup);
    expect(perGroup).toEqual([]);

    const bystanderRooms = await listMyRooms(bystanderClient);
    expect(bystanderRooms).toEqual([
      expect.objectContaining({ id: roomBlocked, groupId: groupD, joined: false }),
    ]);
  });

  it("returns an empty list for an account without groups", async () => {
    const [lonely] = await createTestUsers(1);
    const rooms = await listMyRooms(authenticateAs(lonely));
    expect(rooms).toEqual([]);
  });

  it("refuses anonymous callers", async () => {
    await expect(
      expectRpcError(anonClient.rpc("list_my_open_assignment_rooms"))
    ).resolves.toMatch(/permission denied/);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted open assignment rooms", () => {
  it("lists keyed rooms with the joined flag and drops a ledger-finalized room", async () => {
    const [ana, bruno, diego] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, outsider] = await Promise.all([ana, bruno, diego].map(createE2eeActor));
    const target = { kind: "existing" as const, groupId };
    const open = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    const entered = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    await entered.enter(member.client);
    const finalizing = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    await finalizing.claim(0, [{ participantId: finalizing.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize({
      view: await finalizing.close(), roomKey: finalizing.roomKey, payers: [{ participantIndex: 0, amountCents: 4_500 }],
    })).send();

    const mine = await listMyRooms(member.client);
    expect(mine.map(({ id, joined, expenseId }) => ({ id, joined, expenseId }))).toEqual([
      { id: entered.roomId, joined: true, expenseId: null },
      { id: open.roomId, joined: false, expenseId: null },
    ]);
    expect(mine).toEqual(await listGroupRooms(member.client, groupId));
    expect(await listMyRooms(outsider.client)).toEqual([]);
  });
});
