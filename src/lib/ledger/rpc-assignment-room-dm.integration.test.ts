import { describe, expect, it } from "vitest";
import { equalBytes } from "@/lib/e2ee/bytes";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { AssignmentRoomView } from "@/types/assignment-room";
import type { CreateAssignmentRoomInput } from "@/lib/sync/assignment-rooms";
import {
  decodeAnnounceAssignmentRoomResult,
  decodeAssignmentRoomView,
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
} from "@/lib/ledger/decode-assignment-room";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

type Client = SupabaseClient<Database>;
type KeyedCreateRoomArgs =
  Database["public"]["Functions"]["create_keyed_assignment_room"]["Args"];
type RoomView = AssignmentRoomView;
type Participant = CreateAssignmentRoomInput["participants"][number];

const header = {
  title: "Conta da dupla",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
};

const items = [
  {
    description: "Prato",
    quantityMilliunits: 1_000,
    unitPriceCents: 2_500,
    totalPriceCents: 2_500,
  },
];

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

function participants(host: TestUser, extra: Participant[] = []): Participant[] {
  return [
    { id: crypto.randomUUID(), displayName: host.name, userId: host.id },
    ...extra,
  ];
}

async function roomArgsIn(
  sealer: TestUser,
  groupId: string,
  roomParticipants: Participant[] = participants(sealer)
): Promise<KeyedCreateRoomArgs> {
  const prepared = await prepareActorKeyedRoom(await createE2eeActor(sealer), {
    groupTarget: { kind: "existing", groupId },
    header,
    items,
    participants: roomParticipants,
  });
  return prepared.args;
}

async function createRoom(
  client: Client,
  args: KeyedCreateRoomArgs
): Promise<RoomView> {
  return rpcDecoded(
    client,
    "create_keyed_assignment_room",
    args,
    decodeAssignmentRoomView
  );
}

async function joinRoom(
  client: Client,
  roomId: string,
  roomJoinToken: string,
  roomMemberToken: string,
  displayName: string
): Promise<RoomView> {
  return rpcDecoded(
    client,
    "join_assignment_room",
    {
      p_room_id: roomId,
      p_join_token: roomJoinToken,
      p_member_token: roomMemberToken,
      p_display_name: displayName,
    },
    decodeAssignmentRoomView
  );
}

async function dmPair(): Promise<{
  host: TestUser;
  partner: TestUser;
  hostClient: Client;
  partnerClient: Client;
  dmId: string;
}> {
  const [host, partner] = await createTestUsers(2);
  const hostClient = authenticateAs(host);
  const partnerClient = authenticateAs(partner);
  const { groupId: dmId } = await rpcDecoded(
    hostClient,
    "get_or_create_dm",
    await dmArgs(host, partner.id),
    decodeMutationAck
  );
  return { host, partner, hostClient, partnerClient, dmId };
}

describe.skipIf(!isIntegrationTestReady)("assignment rooms on DMs", () => {
  it("opens a room against the DM and normalizes the stored group target", async () => {
    const { host, hostClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    const view = await createRoom(hostClient, args);
    if (view.role !== "host") {
      throw new Error("expected the creator to receive a host view");
    }
    expect(view.groupTarget).toEqual({ kind: "existing", groupId: dmId });

    const stored = await withPg(async (db) => {
      const result = await db.query<{ group_target: Json }>(
        "select group_target from public.assignment_rooms where id = $1",
        [args.p_room_id]
      );
      return result.rows[0].group_target;
    });
    expect(stored).toEqual({ kind: "existing", groupId: dmId });
  });

  it("rejects a DM room with a second participant, guest or partner alike", async () => {
    const { host, partner, hostClient, dmId } = await dmPair();
    const withGuest = await roomArgsIn(host, dmId, participants(host, [
      { id: crypto.randomUUID(), displayName: "Convidada", userId: null },
    ]));
    expect(
      await expectRpcError(hostClient.rpc("create_keyed_assignment_room", withGuest))
    ).toContain("invalid_argument");

    const withPartner = await roomArgsIn(host, dmId, participants(host, [
      {
        id: crypto.randomUUID(),
        displayName: partner.name,
        userId: partner.id,
      },
    ]));
    expect(
      await expectRpcError(hostClient.rpc("create_keyed_assignment_room", withPartner))
    ).toContain("invalid_argument");
  });

  it("rejects a room against the DM from an account outside the pair", async () => {
    const { host, dmId } = await dmPair();
    const [outsider] = await createTestUsers(1);
    const outsiderClient = authenticateAs(outsider);
    const args = await roomArgsIn(host, dmId, participants(outsider));
    expect(
      await expectRpcError(outsiderClient.rpc("create_keyed_assignment_room", args))
    ).toContain("not_a_member");
  });

  it("admits the partner through the join link and records the partner's account", async () => {
    const { host, partner, hostClient, partnerClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    const created = await createRoom(hostClient, args);
    const joined = await joinRoom(
      partnerClient,
      args.p_room_id,
      args.p_join_token,
      memberToken(),
      ""
    );
    expect(joined.role).toBe("participant");
    expect(joined.room.revision).toBe(created.room.revision + 1);

    const rows = await withPg(async (db) => {
      const result = await db.query<{
        user_id: string | null;
        display_name: string;
      }>(
        "select user_id, display_name from public.assignment_room_participants " +
          "where room_id = $1 order by ordinal",
        [args.p_room_id]
      );
      return result.rows;
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ user_id: host.id });
    expect(rows[1]).toMatchObject({ user_id: partner.id, display_name: partner.name });
  });

  it("refuses an anonymous visitor with dm_room_pair_only", async () => {
    const { host, hostClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);
    const anonymous = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    expect(
      await expectRpcError(
        anonymous.rpc("join_assignment_room", {
          p_room_id: args.p_room_id,
          p_join_token: args.p_join_token,
          p_member_token: memberToken(),
          p_display_name: "Bia",
        })
      )
    ).toContain("dm_room_pair_only");
  });

  it("refuses a third onboarded account with dm_room_pair_only", async () => {
    const { host, hostClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);
    const [outsider] = await createTestUsers(1);
    expect(
      await expectRpcError(
        authenticateAs(outsider).rpc("join_assignment_room", {
          p_room_id: args.p_room_id,
          p_join_token: args.p_join_token,
          p_member_token: memberToken(),
          p_display_name: "",
        })
      )
    ).toContain("dm_room_pair_only");
  });

  it("refuses a pair member blocked with the host with dm_room_pair_only", async () => {
    const { host, hostClient, partnerClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);
    const blocked = await partnerClient.rpc("block_user", {
      p_user_id: host.id,
    });
    if (blocked.error) throw new Error(blocked.error.message);

    expect(
      await expectRpcError(
        partnerClient.rpc("join_assignment_room", {
          p_room_id: args.p_room_id,
          p_join_token: args.p_join_token,
          p_member_token: memberToken(),
          p_display_name: "",
        })
      )
    ).toContain("dm_room_pair_only");
  });

  it("lets the accepted partner enter fresh from the DM and denies a third account", async () => {
    const { host, hostClient, partner, partnerClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);
    await acceptInvitation(partner, dmId);

    const entered = await rpcDecoded(
      partnerClient,
      "enter_group_assignment_room",
      { p_room_id: args.p_room_id, p_member_token: memberToken() },
      decodeAssignmentRoomView
    );
    expect(entered.role).toBe("participant");

    const rows = await withPg(async (db) => {
      const result = await db.query<{ user_id: string | null }>(
        "select user_id from public.assignment_room_participants " +
          "where room_id = $1 order by ordinal",
        [args.p_room_id]
      );
      return result.rows;
    });
    expect(rows).toEqual([{ user_id: host.id }, { user_id: partner.id }]);

    const [outsider] = await createTestUsers(1);
    expect(
      await expectRpcError(
        authenticateAs(outsider).rpc("enter_group_assignment_room", {
          p_room_id: args.p_room_id,
          p_member_token: memberToken(),
        })
      )
    ).toContain("not_a_member");
  });

  it("lists the open room in the DM for both pair members", async () => {
    const { host, hostClient, partner, partnerClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);
    await joinRoom(
      partnerClient,
      args.p_room_id,
      args.p_join_token,
      memberToken(),
      ""
    );
    await acceptInvitation(partner, dmId);

    const hostRooms = await rpcDecoded(
      hostClient,
      "list_open_assignment_rooms",
      { p_group_id: dmId },
      decodeOpenAssignmentRooms
    );
    const partnerRooms = await rpcDecoded(
      partnerClient,
      "list_open_assignment_rooms",
      { p_group_id: dmId },
      decodeOpenAssignmentRooms
    );
    expect(hostRooms.map((room) => room.id)).toContain(args.p_room_id);
    expect(partnerRooms.map((room) => room.id)).toContain(args.p_room_id);
    expect(partnerRooms.find((room) => room.id === args.p_room_id)?.joined).toBe(
      true
    );
  });

  it("announces a DM room once and replays the same event", async () => {
    const { host, hostClient, dmId } = await dmPair();
    const args = await roomArgsIn(host, dmId);
    await createRoom(hostClient, args);

    const first = await rpcDecoded(
      hostClient,
      "announce_assignment_room",
      { p_room_id: args.p_room_id },
      decodeAnnounceAssignmentRoomResult
    );
    const replay = await rpcDecoded(
      hostClient,
      "announce_assignment_room",
      { p_room_id: args.p_room_id },
      decodeAnnounceAssignmentRoomResult
    );
    expect(replay.eventId).toBe(first.eventId);

    const events = await withPg(async (db) => {
      const result = await db.query<{ kind: string }>(
        "select kind from public.group_events where payload->>'roomId' = $1",
        [args.p_room_id]
      );
      return result.rows;
    });
    expect(events).toEqual([{ kind: "assignment_room_opened" }]);
  });

  it("names hosted DM rooms after the partner and group rooms after the group", async () => {
    const [host, partner, other] = await createTestUsers(3);
    const hostClient = authenticateAs(host);
    const dmId = (await rpcDecoded(hostClient, "get_or_create_dm", await dmArgs(host, partner.id), decodeMutationAck)).groupId;
    const dmRoom = await createRoom(hostClient, await roomArgsIn(host, dmId));
    const { groupId } = await rpcDecoded(hostClient, "create_group", await createGroupArgs(host, "Sala normal", [other.id]), decodeMutationAck);
    await acceptInvitation(other, groupId);
    const groupRoom = await createRoom(
      hostClient,
      await roomArgsIn(host, groupId)
    );

    const rooms = await rpcDecoded(
      hostClient,
      "list_hosted_assignment_rooms",
      {} as never,
      decodeHostedAssignmentRooms
    );
    expect(rooms.find((room) => room.id === dmRoom.room.id)).toMatchObject({
      groupId: dmId,
      groupName: partner.name,
    });
    expect(rooms.find((room) => room.id === groupRoom.room.id)).toMatchObject({
      groupId,
      groupName: "Sala normal",
    });
  });
});

async function keyedDmPair() {
  const [ana, bruno] = await createTestUsers(2);
  const [host, partner] = await Promise.all([ana, bruno].map(createE2eeActor));
  const { groupId } = await rpcDecoded(host.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
  return { ana, bruno, host, partner, dmId: groupId };
}

async function closedDmRoom(host: E2eeActor, hostName: string, partner: E2eeActor, dmId: string) {
  const room = await openActorRoom(host, { hostName, groupTarget: { kind: "existing", groupId: dmId }, header, items });
  const joined = await room.join(partner.client);
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: joined.participantId, ticks: 60_000 },
  ]);
  return { room, closed: await room.close() };
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment rooms on DMs", () => {
  it("opens a keyed room against the DM that the accepted partner can open", async () => {
    const { ana, bruno, host, partner, dmId } = await keyedDmPair();
    await acceptInvitation(bruno, dmId);
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: { kind: "existing", groupId: dmId }, header, items });
    expect(room.opened.groupTarget).toEqual({ kind: "existing", groupId: dmId });
    expect(equalBytes(await partner.openRoomKey(room.roomId), room.roomKey)).toBe(true);
  });

  it("finalizes into the DM with exactly the two users", async () => {
    const { ana, bruno, host, partner, dmId } = await keyedDmPair();
    await acceptInvitation(bruno, dmId);
    const { room, closed } = await closedDmRoom(host, ana.name, partner, dmId);
    const prepared = await host.prepareRoomFinalize({
      view: closed, roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: closed.room.totalCents }],
    });
    const { room: finalized, ack } = await prepared.send();

    expect(finalized.room.status).toBe("finalized");
    expect(ack).toMatchObject({ groupId: dmId, expenseId: room.roomId });
    expect(prepared.money.participants).toEqual([{ kind: "user", userId: ana.id }, { kind: "user", userId: bruno.id }]);
    expect(prepared.guestKeyring).toBeNull();
    const { balances } = await expectActorsAgree([host, partner], dmId);
    expect(balances).toHaveLength(2);
    expect(balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ana.id, netCents: 1_425 },
      { kind: "user", participantId: bruno.id, netCents: -1_425 },
    ]));
  });

  it("finalizes while the partner is still only invited on the DM", async () => {
    const { ana, bruno, host, partner, dmId } = await keyedDmPair();
    const { room, closed } = await closedDmRoom(host, ana.name, partner, dmId);
    const { ack } = await (await host.prepareRoomFinalize({
      view: closed, roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: closed.room.totalCents }],
    })).send();

    expect(ack.groupId).toBe(dmId);
    const { rows } = await withPg((db) => db.query<{ user_id: string; status: string }>(
      "select user_id, status::text from public.group_members where group_id = $1", [dmId]));
    expect(rows).toEqual(expect.arrayContaining([
      { user_id: ana.id, status: "accepted" }, { user_id: bruno.id, status: "invited" },
    ]));
    expect(rows).toHaveLength(2);
    expect((await expectActorsAgree([host, partner], dmId)).expenses)
      .toEqual([expect.objectContaining({ expenseId: room.roomId, versionNo: 1, lifecycle: "active" })]);
  });
});
