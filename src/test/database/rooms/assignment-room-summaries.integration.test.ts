import { beforeAll, describe, expect, it } from "vitest";
import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import {
  decodeAnnounceAssignmentRoomResult,
  decodeOpenAssignmentRooms,
} from "@/rooms/infrastructure/room-wire";
import {
  decodeSealedRoomSummary,
  decodeSealedRoomView,
  type SealedRoomView,
} from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import type { Database } from "@/shared/backend/database";
import {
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
import { anonymousVisitor, openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

type Client = SupabaseClient<Database>;
type CreateArgs =
  Database["public"]["Functions"]["create_assignment_room"]["Args"];
type RoomView = SealedRoomView;

interface PreparedRoom {
  args: CreateArgs;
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

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<PreparedRoom> {
  const { args, roomKey } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget,
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  return { args, roomKey };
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
): Promise<RoomView> {
  return rpcDecoded(client, name, args as never, decodeSealedRoomView);
}

async function createRoom(
  client: Client,
  args: CreateArgs
): Promise<RoomView> {
  return rpcRoom(client, "create_assignment_room", args);
}

async function claimItem(
  client: Client,
  roomId: string,
  itemId: string,
  itemRevision: number,
  participantId: string,
  ticks: number,
  token: string | null = null
): Promise<RoomView> {
  return rpcRoom(client, "set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: token,
    p_item_id: itemId,
    p_participant_id: participantId,
    p_expected_item_revision: itemRevision,
    p_ticks: ticks,
  });
}

async function claimEveryItemAsHost(
  hostClient: Client,
  created: RoomView
): Promise<RoomView> {
  let view = created;
  for (const item of created.room.items) {
    view = await claimItem(
      hostClient,
      created.room.id,
      item.id,
      item.revision,
      created.room.selfParticipantId,
      120_000
    );
  }
  return view;
}

function joinOutcome(
  channel: RealtimeChannel,
  timeoutMs = 6_000
): Promise<"subscribed" | "denied"> {
  // Policy denial is transport-level with no deterministic hook, so only a
  // wall-clock deadline can resolve it; fake timers cannot drive the socket.
  const { promise, resolve } = Promise.withResolvers<"subscribed" | "denied">();
  const timer = setTimeout(() => resolve("denied"), timeoutMs);
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      clearTimeout(timer);
      resolve("subscribed");
    } else if (
      status === "CHANNEL_ERROR" ||
      status === "TIMED_OUT" ||
      status === "CLOSED"
    ) {
      clearTimeout(timer);
      resolve("denied");
    }
  });
  return promise;
}

async function joinSubscribed(
  makeChannel: () => RealtimeChannel
): Promise<RealtimeChannel> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const channel = makeChannel();
    if ((await joinOutcome(channel, 4_000)) === "subscribed") return channel;
    await channel.unsubscribe();
  }
  throw new Error("group channel did not subscribe");
}

function nextRoomBroadcast(
  channel: RealtimeChannel,
  timeoutMs = 8_000
): Promise<{ payload: Record<string, unknown>; receivedAt: number }> {
  const { promise, resolve, reject } = Promise.withResolvers<{
    payload: Record<string, unknown>;
    receivedAt: number;
  }>();
  // A real Realtime socket has no deterministic delivery hook, so only a
  // wall-clock deadline separates a missing broadcast from a pending test.
  const timer = setTimeout(
    () => reject(new Error("missing assignment_room broadcast")),
    timeoutMs
  );
  channel.on("broadcast", { event: "assignment_room" }, ({ payload }) => {
    clearTimeout(timer);
    resolve({ payload, receivedAt: performance.now() });
  });
  return promise;
}

function expectNoRoomBroadcast(
  channel: RealtimeChannel,
  timeoutMs = 1_200
): Promise<void> {
  // Absence of delivery is the contract and Realtime has no negative ack,
  // so this window cannot be driven by fake timers.
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, timeoutMs);
  channel.on("broadcast", { event: "assignment_room" }, () => {
    clearTimeout(timer);
    reject(new Error("unexpected assignment_room broadcast"));
  });
  return promise;
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment room summaries",
  () => {
    let host: TestUser;
    let member: TestUser;
    let outsider: TestUser;
    let hostClient: Client;
    let memberClient: Client;
    let outsiderClient: Client;
    let anonClient: Client;
    let groupId: string;

    beforeAll(async () => {
      [host, member, outsider] = await createTestUsers(3);
      hostClient = authenticateAs(host);
      memberClient = authenticateAs(member);
      outsiderClient = authenticateAs(outsider);
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
      groupId = await createKeyedGroup({
        owner: host,
        accepted: [member],
        name: "Grupo resumos",
      });
    });

    it("lists entries with exactly the summary keys plus joined and tracks claims", async () => {
      const prepared = await roomArgs(host, existingTarget(groupId));
      const created = await createRoom(hostClient, prepared.args);
      const guestToken = memberToken();
      const guestParticipantId = crypto.randomUUID();
      const guest = await rpcRoom(anonClient, "join_assignment_room", {
        p_room_id: created.room.id,
        p_join_token: prepared.args.p_join_token,
        p_member_token: guestToken,
        p_participant_id: guestParticipantId,
        p_person_ct: await sealedPerson(prepared, guestParticipantId, {
          displayName: "Convidada",
          avatarUrl: null,
        }),
      });
      const memberRoomToken = memberToken();
      const memberParticipantId = crypto.randomUUID();
      const entered = await rpcRoom(memberClient, "enter_group_assignment_room", {
        p_room_id: created.room.id,
        p_member_token: memberRoomToken,
        p_participant_id: memberParticipantId,
        p_person_ct: await sealedPerson(prepared, memberParticipantId, {
          displayName: member.name,
          avatarUrl: "https://lh3.googleusercontent.com/a/avatar.png",
        }),
      });

      const before = await rpcDecoded(
        memberClient,
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenAssignmentRooms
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

      await claimItem(
        memberClient,
        created.room.id,
        entered.room.items[1].id,
        entered.room.items[1].revision,
        entered.room.selfParticipantId,
        60_000,
        memberRoomToken
      );
      const guestClaimed = await claimItem(
        anonClient,
        created.room.id,
        guest.room.items[0].id,
        guest.room.items[0].revision,
        guest.room.selfParticipantId,
        120_000,
        guestToken
      );

      const after = await rpcDecoded(
        hostClient,
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenAssignmentRooms
      );
      const progress = after.find((room) => room.id === created.room.id);
      if (!progress) throw new Error("missing room in the list after the claim");
      expect(progress.itemCount).toBe(2);
      expect(progress.ownedItemCount).toBe(1);
      const openedProgress = await openSealedRoomSummary(progress, await importAeadKey(prepared.roomKey));
      expect(openedProgress.claimers.map((claimer) => claimer.name)).toEqual([
        "Convidada",
        member.name,
      ]);
      expect(openedProgress.claimers[0]).toEqual({
        participantId: guest.room.selfParticipantId,
        userId: null,
        name: "Convidada",
        avatarUrl: null,
      });
      expect(openedProgress.claimers[1].userId).toBe(member.id);
      expect(openedProgress.claimers[1].avatarUrl).toBe("https://lh3.googleusercontent.com/a/avatar.png");

      await rpcRoom(hostClient, "remove_assignment_room_participant", {
        p_room_id: created.room.id,
        p_participant_id: entered.room.selfParticipantId,
        p_expected_revision: guestClaimed.room.revision,
        p_join_token: joinToken("B"),
      });

      const afterRemoval = await rpcDecoded(
        hostClient,
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenAssignmentRooms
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
        { accessToken: async () => member.accessToken! }
      );
      await realtimeMember.realtime.setAuth(member.accessToken!);
      const channel = await joinSubscribed(() =>
        realtimeMember.channel(`user:${member.id}`, { config: { private: true } })
      );

      const created = await createRoom(hostClient, (await roomArgs(host, existingTarget(groupId))).args);
      const claimedRevisions: number[] = [];
      let item = created.room.items[0];
      let ticks = 120_000;
      let received: { payload: Record<string, unknown>; receivedAt: number } | null = null;
      for (let attempt = 1; ; attempt += 1) {
        const message = nextRoomBroadcast(channel, 4_000);
        const updated = await claimItem(
          hostClient,
          created.room.id,
          item.id,
          item.revision,
          created.room.selfParticipantId,
          ticks
        );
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

      const newTarget = await createRoom(
        hostClient,
        (await roomArgs(host, { kind: "new", name: "Sala nova" })).args
      );
      await Promise.all([
        expectNoRoomBroadcast(channel),
        claimItem(
          hostClient,
          newTarget.room.id,
          newTarget.room.items[0].id,
          newTarget.room.items[0].revision,
          newTarget.room.selfParticipantId,
          120_000
        ),
      ]);

      await channel.unsubscribe();
    }, 120_000);

    it("serves the opened event with its live summary through get_ledger_conversation", async () => {
      const draft = await roomArgs(host, existingTarget(groupId));
      const created = await createRoom(hostClient, draft.args);
      await rpc<{ eventId: number }>(hostClient, "announce_assignment_room", {
        p_room_id: created.room.id,
      });

      const conversation = await readFixtureConversation(memberClient, groupId);

      const opened = conversation.events.filter(
        (event) => event.kind === "assignment_room_opened"
      );
      expect(opened).toHaveLength(1);
      expect(opened[0].payload.roomId).toBe(created.room.id);
      expect(Object.keys(opened[0]).sort()).toEqual([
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
      expect(Object.keys(opened[0].assignmentRoom!).sort()).toEqual(SUMMARY_KEYS);
      expect(opened[0].assignmentRoom!.id).toBe(created.room.id);
      expect(opened[0].assignmentRoom!.groupId).toBe(groupId);
      expect(opened[0].assignmentRoom!.status).toBe("open");
      const openedRoom = opened[0].assignmentRoom;
      if (!openedRoom) throw new Error("opened event without an assignment room");
      const openedSummary = await openSealedRoomSummary(openedRoom, await importAeadKey(draft.roomKey));
      expect(openedSummary.totalCents).toBe(ROOM_TOTAL_CENTS);
      expect(opened[0].assignmentRoom!.itemCount).toBe(2);
      expect(opened[0].assignmentRoom!.ownedItemCount).toBe(0);
      expect(opened[0].assignmentRoom!.claimers).toEqual([]);
      expect(opened[0].assignmentRoom!.expenseId).toBeNull();
      expect(opened[0].assignmentRoomAccess).toBe("none");

      const claimed = await claimEveryItemAsHost(hostClient, created);
      const closed = await rpcRoom(hostClient, "close_assignment_room", {
        p_room_id: created.room.id,
        p_expected_revision: claimed.room.revision,
      });
      const actor = await createE2eeActor(host);
      const roomKey = await actor.openRoomKey(created.room.id);
      const closedView = await openSealedRoomView(closed, await importAeadKey(roomKey));
      if (closedView.role !== "host") {
        throw new Error("expected a host view to build the expense payload");
      }
      const prepared = await actor.prepareRoomFinalize({
        view: closedView,
        roomKey,
        payers: [{ participantIndex: 0, amountCents: closedView.room.totalCents }],
      });
      await prepared.send();

      const finalizedRead = await readFixtureConversation(memberClient, groupId);
      const finalizedOpened = finalizedRead.events.find(
        (event) =>
          event.kind === "assignment_room_opened" &&
          event.payload.roomId === created.room.id
      );
      expect(finalizedOpened).toBeDefined();
      expect(finalizedOpened?.assignmentRoom?.status).toBe("finalized");
      expect(finalizedOpened?.assignmentRoom?.expenseId).toBe(created.room.id);

      await expect(
        expectRpcError(
          conversationRpc(outsiderClient, conversationArgs(groupId))
        )
      ).resolves.toContain("not_a_member");
      await expect(
        expectRpcError(
          conversationRpc(anonClient, conversationArgs(groupId))
        )
      ).resolves.toMatch(/permission denied/);
    });

    it("keeps the summary serializer out of client reach", async () => {
      const created = await createRoom(hostClient, (await roomArgs(host, existingTarget(groupId))).args);
      await expect(
        expectRpcError(
          memberClient.rpc("assignment_room_summary_json", {
            p_room_id: created.room.id,
          })
        )
      ).resolves.toMatch(/permission denied/);
    });
  }
);

async function keyedAnnouncedRoom() {
  const [ana, bruno, diego] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member, outsider] = await Promise.all([ana, bruno, diego].map(createE2eeActor));
  const room = await openActorRoom(host, {
    hostName: ana.name, groupTarget: { kind: "existing", groupId }, header: HEADER, items: ITEMS,
  });
  actorRpcValue(await host.client.rpc("announce_assignment_room", { p_room_id: room.roomId }), decodeAnnounceAssignmentRoomResult);
  return { host, member, outsider, groupId, room };
}

async function openedEvent(reader: E2eeActor, groupId: string, roomId: string) {
  const { events } = await readFixtureConversation(reader.client, groupId);
  return events.find((event) => event.kind === "assignment_room_opened" && event.payload.roomId === roomId);
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room summaries", () => {
  it("serves the opened event with its live summary through the ledger conversation", async () => {
    const { host, member, outsider, groupId, room } = await keyedAnnouncedRoom();
    const opened = await openedEvent(member, groupId, room.roomId);
    expect(opened).toMatchObject({
      ledgerPosition: null, assignmentRoomAccess: "none",
      assignmentRoom: {
        id: room.roomId, groupId, status: "open",
        itemCount: 2, ownedItemCount: 0, claimers: [], expenseId: null,
      },
    });
    if (!opened?.assignmentRoom) throw new Error("opened event without an assignment room");
    const openedSummary = await openSealedRoomSummary(opened.assignmentRoom, await importAeadKey(room.roomKey));
    expect(openedSummary.totalCents).toBe(ROOM_TOTAL_CENTS);
    expect(Object.keys(opened?.assignmentRoom ?? {}).sort()).toEqual(SUMMARY_KEYS);

    for (const itemIndex of [0, 1]) await room.claim(itemIndex, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: ROOM_TOTAL_CENTS }],
    })).send();
    expect((await openedEvent(member, groupId, room.roomId))?.assignmentRoom)
      .toMatchObject({ id: room.roomId, status: "finalized", ownedItemCount: 2, expenseId: room.roomId });

    expect(await expectRpcError(conversationRpc(outsider.client, conversationArgs(groupId)))).toBe("not_a_member");
    expect(await expectRpcError(conversationRpc(anonymousVisitor(), conversationArgs(groupId))))
      .toMatch(/permission denied/);
  });

  it("tells each reader whether they joined the room or were removed from it", async () => {
    const { host, member, groupId, room } = await keyedAnnouncedRoom();
    const access = async (reader: E2eeActor) => (await openedEvent(reader, groupId, room.roomId))?.assignmentRoomAccess;
    expect(await access(host)).toBe("joined");
    expect(await access(member)).toBe("none");

    const entered = await room.enter(member.client);
    expect(await access(member)).toBe("joined");
    room.track(await openSealedRoomView(actorRpcValue(await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId, p_participant_id: entered.participantId,
      p_expected_revision: room.snapshot().revision, p_join_token: joinToken("B"),
    }), decodeSealedRoomView), await importAeadKey(room.roomKey)));
    expect(await access(member)).toBe("removed");
  });
});
