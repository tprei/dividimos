import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AssignmentGroupTarget, CreateRoomInput } from "@/rooms/domain/room";
import { decodeAnnounceRoomResult, decodeOpenRooms } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomSummary } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { Database } from "@/shared/backend/database";
import {
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  decodeRpcData,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { conversationArgs, conversationRpc, readFixtureConversation } from "@/test/chat-fixture";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hostPays, openActorRoom, prepareHostRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { expectNoBroadcast, joinSubscribed, nextBroadcast } from "@/test/realtime-channel";
import {
  claimCall,
  joinRoomCall,
  joinToken,
  randomMemberToken,
  removeParticipantCall,
  sealedRoomView,
  type CreateRoomArgs,
} from "@/test/room-rpc";

type Client = SupabaseClient<Database>;

interface PreparedRoom {
  args: CreateRoomArgs;
  roomKey: Uint8Array;
}

const SUMMARY_KEYS = [
  "claimers",
  "createdAt",
  "expenseId",
  "groupId",
  "headerCt",
  "host",
  "id",
  "itemCount",
  "ownedItemCount",
  "revision",
  "status",
  "summaryCt",
];

const HEADER = {
  title: "Conta com progresso",
  occurredOn: "2026-09-26",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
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
  {
    description: "Refrigerante",
    quantityMilliunits: 1_000,
    unitPriceCents: 2_000,
    totalPriceCents: 2_000,
    splitMode: "per_unit",
  },
];
const ROOM_TOTAL_CENTS = 6_700;

function existingTarget(groupId: string): AssignmentGroupTarget {
  return { kind: "existing", groupId };
}

function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget) {
  return prepareHostRoom(host, { groupTarget, header: HEADER, items: ITEMS });
}

async function sealedPerson(
  prepared: PreparedRoom,
  participantId: string,
  person: { displayName: string; avatarUrl: string | null },
): Promise<string> {
  const ct = await sealRoomPerson({
    roomId: prepared.args.p_room_id,
    slotId: participantId,
    key: await importAeadKey(prepared.roomKey),
    person: { v: 1, ...person },
  });
  return toPgBytea(ct);
}

function createRoom(client: Client, args: CreateRoomArgs) {
  return sealedRoomView(client.rpc("create_assignment_room", args));
}

describe.skipIf(!isIntegrationTestReady)("assignment room summaries", () => {
  let host: TestUser;
  let member: TestUser;
  let hostClient: Client;
  let memberClient: Client;
  let anonClient: Client;
  let groupId: string;

  beforeAll(async () => {
    [host, member] = await createTestUsers(2);
    hostClient = authenticateAs(host);
    memberClient = authenticateAs(member);
    anonClient = anonymousVisitor();
    groupId = await createKeyedGroup({
      owner: host,
      accepted: [member],
      name: "Grupo resumos",
    });
  });

  it("lists entries with exactly the summary keys plus joined and tracks claims", async () => {
    const prepared = await roomArgs(host, existingTarget(groupId));
    const created = await createRoom(hostClient, prepared.args);
    const guestToken = randomMemberToken();
    const guest = await sealedRoomView(
      joinRoomCall(anonClient, prepared, { memberToken: guestToken, displayName: "Convidada" }),
    );
    const memberRoomToken = randomMemberToken();
    const memberParticipantId = crypto.randomUUID();
    const entered = await sealedRoomView(
      memberClient.rpc("enter_group_assignment_room", {
        p_room_id: created.room.id,
        p_member_token: memberRoomToken,
        p_participant_id: memberParticipantId,
        p_person_ct: await sealedPerson(prepared, memberParticipantId, {
          displayName: member.name,
          avatarUrl: "https://lh3.googleusercontent.com/a/avatar.png",
        }),
      }),
    );

    const before = await rpcDecoded(
      memberClient,
      "list_open_assignment_rooms",
      { p_group_id: groupId },
      decodeOpenRooms,
    );
    const entry = before.find((room) => room.id === created.room.id);
    if (!entry) throw new Error("missing room in the member's list");
    expect(Object.keys(entry).sort()).toEqual([...SUMMARY_KEYS, "joined"].sort());
    expect(entry.groupId).toBe(groupId);
    expect(entry.status).toBe("open");
    expect(Number.isInteger(entry.revision) && entry.revision >= 1).toBe(true);
    expect(typeof entry.createdAt).toBe("string");
    expect(entry.itemCount).toBe(2);
    expect(entry.ownedItemCount).toBe(0);
    expect(entry.claimers).toEqual([]);
    expect(entry.expenseId).toBeNull();
    expect(entry.joined).toBe(true);

    const openedEntry = await openSealedRoomSummary(entry, await importAeadKey(prepared.roomKey));
    expect(openedEntry.title).toBe(HEADER.title);
    expect(openedEntry.occurredOn).toBe(HEADER.occurredOn);
    expect(openedEntry.totalCents).toBe(ROOM_TOTAL_CENTS);
    expect(openedEntry.host.id).toBe(host.id);
    expect(openedEntry.host.name).toBe(host.name);

    await sealedRoomView(
      claimCall(memberClient, created.room.id, {
        memberToken: memberRoomToken,
        item: entered.room.items[1],
        participantId: entered.room.selfParticipantId,
        ticks: 60_000,
      }),
    );
    const guestClaimed = await sealedRoomView(
      claimCall(anonClient, created.room.id, {
        memberToken: guestToken,
        item: guest.room.items[0],
        participantId: guest.room.selfParticipantId,
        ticks: 120_000,
      }),
    );

    const after = await rpcDecoded(hostClient, "list_open_assignment_rooms", { p_group_id: groupId }, decodeOpenRooms);
    const progress = after.find((room) => room.id === created.room.id);
    if (!progress) throw new Error("missing room in the list after the claim");
    expect(progress.itemCount).toBe(2);
    expect(progress.ownedItemCount).toBe(1);
    const openedProgress = await openSealedRoomSummary(progress, await importAeadKey(prepared.roomKey));
    expect(openedProgress.claimers.map((claimer) => claimer.name)).toEqual(["Convidada", member.name]);
    expect(openedProgress.claimers[0]).toEqual({
      participantId: guest.room.selfParticipantId,
      userId: null,
      name: "Convidada",
      avatarUrl: null,
    });
    expect(openedProgress.claimers[1].userId).toBe(member.id);
    expect(openedProgress.claimers[1].avatarUrl).toBe("https://lh3.googleusercontent.com/a/avatar.png");

    await sealedRoomView(
      removeParticipantCall(hostClient, created.room.id, {
        participantId: entered.room.selfParticipantId,
        revision: guestClaimed.room.revision,
        joinToken: joinToken("B"),
      }),
    );

    const afterRemoval = await rpcDecoded(
      hostClient,
      "list_open_assignment_rooms",
      { p_group_id: groupId },
      decodeOpenRooms,
    );
    const remaining = afterRemoval.find((room) => room.id === created.room.id);
    expect(remaining).toBeDefined();
    expect(remaining!.claimers.map((claimer) => claimer.userId)).toEqual([null]);
    expect(remaining!.ownedItemCount).toBe(1);
  });

  it("broadcasts the live summary on each member's user topic for existing rooms only", async () => {
    const realtimeMember = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { accessToken: async () => member.accessToken! },
    );
    await realtimeMember.realtime.setAuth(member.accessToken!);
    const channel = await joinSubscribed(() =>
      realtimeMember.channel(`user:${member.id}`, { config: { private: true } }),
    );

    const created = await createRoom(hostClient, (await roomArgs(host, existingTarget(groupId))).args);
    const claimedRevisions: number[] = [];
    let item = created.room.items[0];
    let ticks = 120_000;
    let received: { payload: Record<string, unknown>; receivedAt: number } | null = null;
    for (let attempt = 1; ; attempt += 1) {
      const message = nextBroadcast(channel, "assignment_room", { timeoutMs: 4_000 });
      const claim = { memberToken: null, item, participantId: created.room.selfParticipantId, ticks };
      const updated = await sealedRoomView(claimCall(hostClient, created.room.id, claim));
      claimedRevisions.push(updated.room.revision);
      item = updated.room.items.find((candidate) => candidate.id === item.id)!;
      received = await message.catch(() => null);
      if (received) break;
      if (attempt === 3) throw new Error("missing assignment_room broadcast");
      ticks = ticks === 120_000 ? 60_000 : 120_000;
    }

    expect(Object.keys(received.payload).sort()).toEqual(["id", "room"]);
    const wire = received.payload.room;
    expect(Object.keys(wire as object).sort()).toEqual(SUMMARY_KEYS);
    const room = decodeRpcData("assignment_room broadcast", wire, decodeSealedRoomSummary);
    expect(room.id).toBe(created.room.id);
    expect(room.groupId).toBe(groupId);
    expect(claimedRevisions).toContain(room.revision);
    const serialized = JSON.stringify(received.payload);
    expect(serialized).not.toMatch(/arm[jm]1_/);
    expect(serialized).not.toContain("assignment:");
    expect(serialized).not.toContain(HEADER.title);

    const newTarget = await createRoom(hostClient, (await roomArgs(host, { kind: "new", name: "Sala nova" })).args);
    await Promise.all([
      expectNoBroadcast(channel, "assignment_room", 1_200),
      sealedRoomView(
        claimCall(hostClient, newTarget.room.id, {
          memberToken: null,
          item: newTarget.room.items[0],
          participantId: newTarget.room.selfParticipantId,
          ticks: 120_000,
        }),
      ),
    ]);

    await channel.unsubscribe();
  }, 120_000);

  it("keeps the summary serializer out of client reach", async () => {
    const created = await createRoom(hostClient, (await roomArgs(host, existingTarget(groupId))).args);
    await expect(
      expectRpcError(
        memberClient.rpc("assignment_room_summary_json", {
          p_room_id: created.room.id,
        }),
      ),
    ).resolves.toMatch(/permission denied/);
  });
});

async function keyedAnnouncedRoom() {
  const [ana, bruno, diego] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member, outsider] = await Promise.all([ana, bruno, diego].map(createE2eeActor));
  const input = { hostName: ana.name, groupTarget: existingTarget(groupId), header: HEADER, items: ITEMS };
  const unannouncedRoom = await openActorRoom(host, input);
  await unannouncedRoom.enter(member.client);
  const room = await openActorRoom(host, input);
  actorRpcValue(
    await host.client.rpc("announce_assignment_room", { p_room_id: room.roomId }),
    decodeAnnounceRoomResult,
  );
  return { host, member, outsider, groupId, room };
}

async function openedEvent(reader: E2eeActor, groupId: string, roomId: string) {
  const { events } = await readFixtureConversation(reader.client, groupId);
  const opened = events.filter((event) => event.kind === "assignment_room_opened");
  expect(opened).toHaveLength(1);
  expect(opened[0].payload.roomId).toBe(roomId);
  return opened[0];
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room summaries", () => {
  it("serves the opened event with its live summary through the ledger conversation", async () => {
    const { host, member, outsider, groupId, room } = await keyedAnnouncedRoom();
    const opened = await openedEvent(member, groupId, room.roomId);
    expect(Object.keys(opened).sort()).toEqual([
      "actor",
      "actorId",
      "assignmentRoom",
      "assignmentRoomAccess",
      "createdAt",
      "expenseId",
      "groupId",
      "id",
      "kind",
      "ledgerPosition",
      "payload",
      "settlementId",
      "subjectUserId",
    ]);
    expect(opened).toMatchObject({
      ledgerPosition: null,
      assignmentRoomAccess: "none",
      assignmentRoom: {
        id: room.roomId,
        groupId,
        status: "open",
        itemCount: 2,
        ownedItemCount: 0,
        claimers: [],
        expenseId: null,
      },
    });
    if (!opened.assignmentRoom) throw new Error("opened event without an assignment room");
    const openedSummary = await openSealedRoomSummary(opened.assignmentRoom, await importAeadKey(room.roomKey));
    expect(openedSummary.totalCents).toBe(ROOM_TOTAL_CENTS);
    expect(Object.keys(opened.assignmentRoom).sort()).toEqual(SUMMARY_KEYS);

    for (const itemIndex of [0, 1])
      await room.claim(itemIndex, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize(hostPays(room, await room.close(), ROOM_TOTAL_CENTS))).send();
    expect((await openedEvent(member, groupId, room.roomId)).assignmentRoom).toMatchObject({
      id: room.roomId,
      status: "finalized",
      ownedItemCount: 2,
      expenseId: room.roomId,
    });

    expect(await expectRpcError(conversationRpc(outsider.client, conversationArgs(groupId)))).toBe("not_a_member");
    expect(await expectRpcError(conversationRpc(anonymousVisitor(), conversationArgs(groupId)))).toMatch(
      /permission denied/,
    );
  });

  it("tells each reader whether they joined the room or were removed from it", async () => {
    const { host, member, groupId, room } = await keyedAnnouncedRoom();
    const access = async (reader: E2eeActor) => (await openedEvent(reader, groupId, room.roomId)).assignmentRoomAccess;
    expect(await access(host)).toBe("joined");
    expect(await access(member)).toBe("none");

    const entered = await room.enter(member.client);
    expect(await access(member)).toBe("joined");
    room.track(
      await openSealedRoomView(
        await sealedRoomView(
          removeParticipantCall(host.client, room.roomId, {
            participantId: entered.participantId,
            revision: room.snapshot().revision,
            joinToken: joinToken("B"),
          }),
        ),
        await importAeadKey(room.roomKey),
      ),
    );
    expect(await access(member)).toBe("removed");
  });
});
