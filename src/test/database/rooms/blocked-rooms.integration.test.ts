import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeOpenRooms } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import type { AssignmentGroupTarget, CreateRoomInput } from "@/rooms/domain/room";
import { keyedRoomArgs, sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { eligiblePayers } from "@/rooms/domain/room-payers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUser,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import type { ActorProjection, E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

type Client = SupabaseClient<Database>;

const header = {
  title: "Almoço",
  occurredOn: "2026-09-26",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
  discountCents: 0,
};

const items: CreateRoomInput["items"] = [
  {
    description: "Prato",
    quantityMilliunits: 1_000,
    unitPriceCents: 2_500,
    totalPriceCents: 2_500,
    splitMode: "per_unit",
  },
];

function joinToken(fill = "A"): string {
  return `armj1_${fill.repeat(43)}`;
}

type Participant = CreateRoomInput["participants"][number];
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

function participant(user: TestUser, overrides: { displayName?: string } = {}): Participant {
  return {
    id: crypto.randomUUID(),
    displayName: user.name,
    userId: user.id,
    ...overrides,
  };
}

function guestParticipant(displayName: string): Participant {
  return { id: crypto.randomUUID(), displayName, userId: null };
}

interface RoomCall {
  roomId: string;
  groupTarget: AssignmentGroupTarget;
  participants: Participant[];
  joinToken: string;
}

function roomCall(overrides: Partial<RoomCall> = {}): RoomCall {
  return {
    roomId: crypto.randomUUID(),
    groupTarget: { kind: "new", name: "Viagem" },
    participants: [],
    joinToken: joinToken(),
    ...overrides,
  };
}

async function rpcRoom(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>,
): Promise<SealedRoomView> {
  return rpcDecoded(client, name, args, decodeSealedRoomView);
}

async function roomArgs(sealer: E2eeActor, call: RoomCall) {
  const { roomKey, ownerKeyCt, groupRoomKey } = await sealer.sealRoomKey({
    roomId: call.roomId,
    groupId: call.groupTarget.kind === "existing" ? call.groupTarget.groupId : undefined,
  });
  const input: CreateRoomInput = {
    groupTarget: call.groupTarget,
    header,
    items,
    participants: call.participants,
  };
  const draft = await sealCreateRoomDraft(input, call.roomId, roomKey);
  return keyedRoomArgs(input, {
    roomId: call.roomId,
    joinToken: call.joinToken,
    ownerKeyCt,
    groupRoomKey,
    draft,
  });
}

async function sendRoom(client: Client, args: CreateArgs): Promise<SealedRoomView> {
  return rpcRoom(client, "create_assignment_room", args);
}

async function createRoom(client: Client, sealer: E2eeActor, call: RoomCall): Promise<SealedRoomView> {
  return sendRoom(client, await roomArgs(sealer, call));
}

async function roomRowCounts(roomId: string): Promise<Record<string, number>> {
  return withPg(async (client) => {
    const result = await client.query<Record<string, string>>(
      "select " +
        "(select count(*) from public.assignment_rooms where id = $1)::text as rooms, " +
        "(select count(*) from public.assignment_room_items where room_id = $1)::text as items, " +
        "(select count(*) from public.assignment_room_participants where room_id = $1)::text as participants, " +
        "(select count(*) from guest_credentials.assignment_room_access where room_id = $1)::text as access",
      [roomId],
    );
    return {
      rooms: Number(result.rows[0].rooms),
      items: Number(result.rows[0].items),
      participants: Number(result.rows[0].participants),
      access: Number(result.rows[0].access),
    };
  });
}

describe.skipIf(!isIntegrationTestReady)("blocked assignment rooms — creation", () => {
  it("allows host self and unrelated onboarded participants", async () => {
    const [ana, carla] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const anaActor = await createE2eeActor(ana);

    const call = roomCall({
      participants: [participant(ana), participant(carla)],
    });
    await createRoom(anaClient, anaActor, call);

    const stored = await withPg(async (client) => {
      const result = await client.query<{ user_id: string | null }>(
        "select user_id from public.assignment_room_participants where room_id = $1 order by ordinal",
        [call.roomId],
      );
      return result.rows.map((row) => row.user_id);
    });
    expect(stored).toEqual([ana.id, carla.id]);
  });

  it("rejects named blocked users in both directions for new and existing group targets", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const brunoClient = authenticateAs(bruno);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);
    await rpcBlock(anaClient, bruno.id);

    for (const target of [
      { kind: "new", name: "Viagem" },
      { kind: "existing", groupId },
    ] as const) {
      expect(
        await denialCode(
          anaClient,
          anaActor,
          roomCall({
            groupTarget: target,
            participants: [participant(ana), participant(bruno)],
          }),
        ),
      ).toBe("member_excluded");
      expect(
        await denialCode(
          brunoClient,
          brunoActor,
          roomCall({
            groupTarget: target,
            participants: [participant(bruno), participant(ana)],
          }),
        ),
      ).toBe("member_excluded");
    }
  });

  it("refuses a group member in a blocked pair with the host from entering the host's group room", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const anaActor = await createE2eeActor(ana);
    const call = roomCall({
      groupTarget: { kind: "existing", groupId },
      participants: [participant(ana)],
    });
    await createRoom(authenticateAs(ana), anaActor, call);
    await rpcBlock(authenticateAs(bruno), ana.id);

    const roomKey = await importAeadKey(await anaActor.openRoomKey(call.roomId));
    const enter = async (user: TestUser) => {
      const participantId = crypto.randomUUID();
      const person = await sealRoomPerson({
        roomId: call.roomId,
        slotId: participantId,
        key: roomKey,
        person: { v: 1, displayName: user.name, avatarUrl: null },
      });
      return authenticateAs(user).rpc("enter_group_assignment_room", {
        p_room_id: call.roomId,
        p_member_token: `armm1_${crypto.randomUUID().replaceAll("-", "")}AAAAAAAAAAA`,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(person),
      });
    };

    expect(await expectRpcError(Promise.resolve(enter(bruno)))).toBe("member_excluded");
    const admitted = await enter(carla);
    expect(admitted.error).toBeNull();
    expect((await roomRowCounts(call.roomId)).participants).toBe(2);
  });

  it("does not create room items participants or credentials after contact denial", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const anaActor = await createE2eeActor(ana);
    await rpcBlock(anaClient, bruno.id);

    const call = roomCall({
      participants: [participant(ana), participant(bruno)],
    });
    expect(await denialCode(anaClient, anaActor, call)).toBe("member_excluded");
    expect(await roomRowCounts(call.roomId)).toEqual({
      rooms: 0,
      items: 0,
      participants: 0,
      access: 0,
    });
  });

  it("keeps room ownership token and idempotency validation", async () => {
    const [ana] = await createTestUsers(1);
    const anaClient = authenticateAs(ana);
    const anaActor = await createE2eeActor(ana);

    const call = roomCall({ participants: [participant(ana)] });
    const args = await roomArgs(anaActor, call);
    await sendRoom(anaClient, args);
    await sendRoom(anaClient, args);

    expect(await denialCode(anaClient, anaActor, { ...call, joinToken: joinToken("B") })).toBe("invalid_argument");

    const [intruder] = await createTestUsers(1);
    expect(await denialCode(authenticateAs(intruder), anaActor, call)).toBe("invalid_argument");

    const access = await withPg(async (client) => {
      const result = await client.query<{ count: string }>(
        "select count(*)::text as count from guest_credentials.assignment_room_access where room_id = $1",
        [call.roomId],
      );
      return Number(result.rows[0].count);
    });
    expect(access).toBe(1);
  });

  it("rejects anonymous and non-member existing-group callers", async () => {
    const [ana, bruno, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const anonClient = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    const call = roomCall({
      groupTarget: { kind: "existing", groupId },
      participants: [participant(ana)],
    });
    const anonError = await expectRpcError(anonClient.rpc("create_assignment_room", await roomArgs(anaActor, call)));
    expect(anonError).toMatch(/permission denied for function create_assignment_room/);

    expect(
      await denialCode(
        authenticateAs(dave),
        anaActor,
        roomCall({
          groupTarget: { kind: "existing", groupId },
          participants: [participant(dave)],
        }),
      ),
    ).toBe("not_a_member");
  });

  it("keeps unknown and non-onboarded participant denial", async () => {
    const [ana] = await createTestUsers(1);
    const notOnboarded = await createTestUser({ onboarded: false });
    const anaClient = authenticateAs(ana);
    const anaActor = await createE2eeActor(ana);

    expect(
      await denialCode(
        anaClient,
        anaActor,
        roomCall({
          participants: [
            participant(ana),
            { id: crypto.randomUUID(), displayName: "Fantasma", userId: crypto.randomUUID() },
          ],
        }),
      ),
    ).toBe("user_not_found");

    expect(
      await denialCode(
        anaClient,
        anaActor,
        roomCall({
          participants: [participant(ana), participant(notOnboarded)],
        }),
      ),
    ).toBe("user_not_found");
  });

  it("does not reinterpret unnamed guests as blocked registered users", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    const anaActor = await createE2eeActor(ana);
    await rpcBlock(anaClient, bruno.id);

    const call = roomCall({
      participants: [participant(ana), guestParticipant(bruno.name)],
    });
    const created = await createRoom(anaClient, anaActor, call);

    const roomKey = await importAeadKey(await anaActor.openRoomKey(call.roomId));
    const view = await openSealedRoomView(created, roomKey);

    const stored = await withPg(async (client) => {
      const result = await client.query<{ user_id: string | null }>(
        "select user_id from public.assignment_room_participants where room_id = $1 order by ordinal",
        [call.roomId],
      );
      return result.rows;
    });
    expect(stored).toEqual([{ user_id: ana.id }, { user_id: null }]);
    expect(view.room.participants.map(({ displayName, isGuest }) => ({ displayName, isGuest }))).toEqual([
      { displayName: ana.name, isGuest: false },
      { displayName: bruno.name, isGuest: true },
    ]);
  });
});

async function rpcBlock(client: Client, userId: string): Promise<void> {
  const { error } = await client.rpc("block_user", { p_user_id: userId });
  if (error) {
    throw new Error(`block_user failed: ${error.message}`);
  }
}

async function denialCode(client: Client, sealer: E2eeActor, call: RoomCall): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc("create_assignment_room", await roomArgs(sealer, call))));
}

describe.skipIf(!isIntegrationTestReady)("blocked assignment rooms — visibility and live summary", () => {
  it("hides a blocked host's open group room from the other member of the pair", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const anaActor = await createE2eeActor(ana);
    const call = roomCall({
      groupTarget: { kind: "existing", groupId },
      participants: [participant(ana)],
    });
    await createRoom(authenticateAs(ana), anaActor, call);
    await rpcBlock(authenticateAs(ana), bruno.id);

    const listed = async (user: TestUser) => {
      const rooms = await rpcDecoded(
        authenticateAs(user),
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenRooms,
      );
      return rooms.map((room) => room.id);
    };
    expect(await listed(bruno)).toEqual([]);
    expect(await listed(carla)).toEqual([call.roomId]);
  });

  it("sends a blocked host's live room summary only to members outside the pair", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const anaClient = authenticateAs(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const anaActor = await createE2eeActor(ana);
    const room = await openActorRoom(anaActor, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header,
      items,
    });
    await rpcBlock(anaClient, bruno.id);
    const claimed = await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 60_000 }]);

    const topics = await withPg(async (pg) => {
      const result = await pg.query<{ topic: string }>(
        "select topic from realtime.messages where event = 'assignment_room' and payload->'room'->>'id' = $1 and (payload->'room'->>'revision')::bigint = $2",
        [room.roomId, claimed.room.revision],
      );
      return result.rows.map((row) => row.topic);
    });
    expect(topics).toContain(`user:${carla.id}`);
    expect(topics).toContain(`user:${ana.id}`);
    expect(topics).not.toContain(`user:${bruno.id}`);
  });
});

function nets({ balances }: ActorProjection): Map<string, number> {
  return new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

async function ledgerSlot(roomId: string, participantId: string) {
  const { rows } = await withPg((client) =>
    client.query<{ user_id: string | null; ledger_guest_id: string | null }>(
      "select user_id, ledger_guest_id from public.assignment_room_participants where room_id = $1 and id = $2",
      [roomId, participantId],
    ),
  );
  return rows[0];
}

async function memberships(groupId: string): Promise<Map<string, string>> {
  const { rows } = await withPg((client) =>
    client.query<{ user_id: string; status: string }>(
      "select user_id, status::text from public.group_members where group_id = $1",
      [groupId],
    ),
  );
  return new Map(rows.map(({ user_id, status }) => [user_id, status]));
}

describe.skipIf(!isIntegrationTestReady)("encrypted blocked assignment rooms — join and finalize", () => {
  it.each(["host", "joiner"] as const)("refuses the link when the %s made the block", async (blocker) => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, joiner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: "Viagem" },
      header,
      items,
    });
    if (blocker === "host") await rpcBlock(host.client, bruno.id);
    else await rpcBlock(joiner.client, ana.id);

    await expect(room.join(joiner.client, bruno.name)).rejects.toMatchObject({ code: "member_excluded" });
    expect(await roomRowCounts(room.roomId)).toEqual({ rooms: 1, items: 1, participants: 1, access: 1 });
  });

  it.each(["creator", "joiner"] as const)(
    "refuses a newcomer to another member's group room when the %s made the block",
    async (blocker) => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
      const [creator, host, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
      const room = await openActorRoom(host, {
        hostName: bruno.name,
        groupTarget: { kind: "existing", groupId },
        header,
        items,
      });
      if (blocker === "creator") await rpcBlock(creator.client, carla.id);
      else await rpcBlock(joiner.client, ana.id);

      await expect(room.join(joiner.client, carla.name)).rejects.toMatchObject({ code: "member_excluded" });
      expect(await roomRowCounts(room.roomId)).toMatchObject({ participants: 1 });
    },
  );

  it("still admits a member blocked with the creator and a newcomer blocked with a third member", async () => {
    const [ana, bruno, carla, dani] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [creator, host, member, newcomer] = await Promise.all([ana, bruno, carla, dani].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: bruno.name,
      groupTarget: { kind: "existing", groupId },
      header,
      items,
    });
    await rpcBlock(creator.client, carla.id);
    await rpcBlock(member.client, dani.id);

    const joined = [await room.join(member.client, carla.name), await room.join(newcomer.client, dani.name)];
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 40_000 },
      ...joined.map(({ participantId }) => ({ participantId, ticks: 40_000 })),
    ]);
    const prepared = await host.prepareRoomFinalize({
      view: await room.close(),
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 2_850 }],
    });
    expect(prepared.bindings.filter(({ kind }) => kind === "guest")).toEqual([]);

    await prepared.send();
    expect(await memberships(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
        [carla.id, "accepted"],
        [dani.id, "accepted"],
      ]),
    );
  });

  it("finalizes a joiner the group's creator blocked after they entered as a guest slot", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [creator, host, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: bruno.name,
      groupTarget: { kind: "existing", groupId },
      header,
      items,
    });
    const joined = await room.join(joiner.client, carla.name);
    await rpcBlock(creator.client, carla.id);
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const closed = await room.close();
    expect(closed.room.participants.find(({ id }) => id === joined.participantId)?.isGuest).toBe(true);
    expect(eligiblePayers(closed).map(({ userId }) => userId)).toEqual([bruno.id]);
    const prepared = await host.prepareRoomFinalize({
      view: closed,
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 2_850 }],
    });
    const [guest] = prepared.bindings.filter(({ kind }) => kind === "guest");
    expect(guest.roomParticipantId).toBe(joined.participantId);

    await prepared.send();
    expect(await ledgerSlot(room.roomId, joined.participantId)).toEqual({
      user_id: carla.id,
      ledger_guest_id: guest.participantId,
    });
    expect(await memberships(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
      ]),
    );
    expect(nets(await expectActorsAgree([creator, host], groupId))).toEqual(
      new Map([
        [bruno.id, 1_425],
        [guest.participantId, -1_425],
      ]),
    );
  });

  it("finalizes a room that named the person before the block as a guest slot instead of inviting", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, blocked] = await Promise.all([ana, bruno].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: "Sala antes do bloqueio" },
      header,
      items,
      named: [{ id: crypto.randomUUID(), displayName: bruno.name, userId: bruno.id }],
    });
    const joined = await room.join(blocked.client, bruno.name);
    await rpcBlock(blocked.client, ana.id);
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const prepared = await host.prepareRoomFinalize({
      view: await room.close(),
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 2_850 }],
    });
    const [guest] = prepared.bindings.filter(({ kind }) => kind === "guest");
    expect(guest.roomParticipantId).toBe(joined.participantId);
    expect(prepared.args.p_invitee_wraps).toEqual([]);

    const { ack } = await prepared.send();
    expect(await memberships(ack.groupId)).toEqual(new Map([[ana.id, "accepted"]]));
    expect(prepared.money.participants).toEqual([
      { kind: "user", userId: ana.id },
      { kind: "guest", guestId: guest.participantId, displayName: bruno.name },
    ]);
    expect(nets(await expectActorsAgree([host], ack.groupId))).toEqual(
      new Map([
        [ana.id, 1_425],
        [guest.participantId, -1_425],
      ]),
    );
  });

  it("finalizes a group room as a guest slot for a member who blocked the host after entering", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header,
      items,
    });
    const entered = await room.enter(member.client, bruno.name);
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: entered.participantId, ticks: 60_000 },
    ]);
    await rpcBlock(member.client, ana.id);

    const memberView = await openSealedRoomView(
      actorRpcValue(
        await member.client.rpc("get_assignment_room", {
          p_room_id: room.roomId,
          p_member_token: entered.memberToken,
        }),
        decodeSealedRoomView,
      ),
      await importAeadKey(room.roomKey),
    );
    expect(memberView.room.participants.find(({ id }) => id === entered.participantId)?.isGuest).toBe(false);
    const closed = await room.close();
    expect(closed.room.participants.find(({ id }) => id === entered.participantId)?.isGuest).toBe(true);
    const prepared = await host.prepareRoomFinalize({
      view: closed,
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 2_850 }],
    });
    const [guest] = prepared.bindings.filter(({ kind }) => kind === "guest");
    expect(prepared.money.participants).toEqual([
      { kind: "user", userId: ana.id },
      { kind: "guest", guestId: guest.participantId, displayName: bruno.name },
    ]);

    await prepared.send();
    expect(await memberships(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
      ]),
    );
    expect(nets(await expectActorsAgree([host, member], groupId))).toEqual(
      new Map([
        [ana.id, 1_425],
        [guest.participantId, -1_425],
      ]),
    );
  });
});
