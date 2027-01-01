import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  queryRows,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { raceOnRoomLock } from "@/test/db-race-barrier";
import { readFixtureMetadata } from "@/test/chat-fixture";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { RoomView, CreateRoomInput } from "@/rooms/domain/room";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hostPays, openActorRoom, prepareHostRoom, readActorRoomBill } from "@/test/e2ee-actor-room";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  cancelRoomCall,
  joinRoomCall,
  joinToken,
  memberToken,
  readRoomCall,
  removeParticipantCall,
  roomPersonArgs,
  sealedRoomView,
  type CreateRoomArgs,
} from "@/test/room-rpc";
import { roomHeader, roomLine } from "@/test/room-domain-fixtures";

type Client = SupabaseClient<Database>;

const HEADER = roomHeader("Conta compartilhada");
const ITEMS: CreateRoomInput["items"] = [roomLine("Pizza", 4_000)];

function createArgs(
  host: TestUser,
  named: CreateRoomInput["participants"] = [],
  groupTarget: CreateRoomInput["groupTarget"] = {
    kind: "new",
    name: "Conta compartilhada",
  },
) {
  return prepareHostRoom(host, { groupTarget, header: HEADER, items: ITEMS, named });
}

function createRoom(client: Client, args: CreateRoomArgs): Promise<SealedRoomView> {
  return sealedRoomView(client.rpc("create_assignment_room", args));
}

function joinRoom(client: Client, room: Parameters<typeof joinRoomCall>[1], member: string, displayName: string) {
  return sealedRoomView(joinRoomCall(client, room, { memberToken: member, displayName }));
}

function readHostRoom(client: Client, roomId: string) {
  return sealedRoomView(readRoomCall(client, roomId, null));
}

async function openRoom(view: SealedRoomView, roomKey: Uint8Array): Promise<RoomView> {
  return openSealedRoomView(view, await importAeadKey(roomKey));
}

describe.skipIf(!isIntegrationTestReady)("assignment room guest capabilities", () => {
  let host: TestUser;
  let selected: TestUser;
  let outsider: TestUser;
  let hostClient: Client;
  let selectedClient: Client;
  let outsiderClient: Client;
  let anonClient: Client;

  beforeAll(async () => {
    [host, selected, outsider] = await createTestUsers(3);
    hostClient = authenticateAs(host);
    selectedClient = authenticateAs(selected);
    outsiderClient = authenticateAs(outsider);
    anonClient = anonymousVisitor();
  });

  it("joins anonymously without creating group membership", async () => {
    const room = await createArgs(host);
    const { args, roomKey } = room;
    await createRoom(hostClient, args);
    const countsSql =
      "select (select count(*) from public.group_members)::int as members, " +
      "(select count(*) from public.groups)::int as groups";
    const before = await queryRows(countsSql);

    const view = await joinRoom(anonClient, room, memberToken("B"), "Convidada");

    expect(view.role).toBe("participant");
    expect((await openRoom(view, roomKey)).room.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: view.room.selfParticipantId,
          ordinal: 1,
          displayName: "Convidada",
          removed: false,
        }),
      ]),
    );
    expect(await queryRows(countsSql)).toEqual(before);
  });

  it("stays open to everyone when a guest's name was sealed with another key", async () => {
    const room = await createArgs(host);
    const { args, roomKey } = room;
    await createRoom(hostClient, args);
    const wrongKey = { ...room, roomKey: new Uint8Array(32).fill(7) };
    const stranger = await joinRoom(anonClient, wrongKey, memberToken("S"), "Intrusa");
    const second = await joinRoom(anonymousVisitor(), room, memberToken("T"), "Bia");

    for (const view of [await readHostRoom(hostClient, args.p_room_id), second]) {
      const opened = await openRoom(view, roomKey);
      expect(opened.room.participants.map(({ id, displayName }) => [id, displayName])).toEqual([
        [opened.room.participants[0].id, host.name],
        [stranger.room.selfParticipantId, "Nome ilegível"],
        [second.room.selfParticipantId, "Bia"],
      ]);
    }
  });

  it("keeps same-name guests distinct and retries by member capability after rotation", async () => {
    const room = await createArgs(host);
    const { args, roomKey } = room;
    const created = await createRoom(hostClient, args);
    const firstToken = memberToken("C");
    const secondToken = memberToken("D");
    const first = await joinRoom(anonClient, room, firstToken, "Alex");
    const second = await joinRoom(anonClient, room, secondToken, "Alex");
    expect(first.room.selfParticipantId).not.toBe(second.room.selfParticipantId);
    expect((await openRoom(second, roomKey)).room.participants.filter((p) => p.displayName === "Alex")).toHaveLength(2);

    await rpcOk(hostClient, "rotate_assignment_room_join", {
      p_room_id: args.p_room_id,
      p_join_token: joinToken("E"),
    });
    const retry = await joinRoom(anonClient, room, firstToken, "Changed");
    expect(retry.room.selfParticipantId).toBe(first.room.selfParticipantId);
    expect(
      (await openRoom(retry, roomKey)).room.participants.find((p) => p.id === first.room.selfParticipantId)
        ?.displayName,
    ).toBe("Alex");
    expect(created.room.topic).toBe(retry.room.topic);
  });

  it("keeps a preseeded account on its own row and admits a new account holder", async () => {
    const selectedId = crypto.randomUUID();
    const room = await createArgs(host, [{ id: selectedId, displayName: selected.name, userId: selected.id }]);
    const { args, roomKey } = room;
    await createRoom(hostClient, args);

    const view = await joinRoom(selectedClient, room, memberToken("F"), selected.name);
    expect(view.room.selfParticipantId).toBe(selectedId);

    // The invitation is the authorization. The joiner seals its own profile name.
    const joined = await joinRoom(outsiderClient, room, memberToken("G"), outsider.name);
    expect(joined.role).toBe("participant");
    expect(joined).not.toHaveProperty("groupTarget");
    expect(joined).not.toHaveProperty("participantRefs");
    expect(joined.room.selfParticipantId).not.toBe(selectedId);
    const admitted = (await openRoom(joined, roomKey)).room.participants.find(
      (p) => p.id === joined.room.selfParticipantId,
    );
    expect(admitted?.displayName).toBe(outsider.name);
    expect(admitted?.isGuest).toBe(false);

    const retry = await joinRoom(outsiderClient, room, memberToken("G"), "Outro nome");
    expect(retry.room.selfParticipantId).toBe(joined.room.selfParticipantId);
    expect(retry.room.participants).toHaveLength(3);

    const hostView = await readHostRoom(hostClient, args.p_room_id);
    expect(hostView.role).toBe("host");
    expect(hostView.room.participants.filter((p) => !p.removed)).toHaveLength(3);
  });

  it("refuses a removed account and an account excluded from the group", async () => {
    const room = await createArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const joined = await joinRoom(selectedClient, room, memberToken("a"), selected.name);
    await sealedRoomView(
      removeParticipantCall(hostClient, args.p_room_id, {
        participantId: joined.room.selfParticipantId,
        revision: created.room.revision + 1,
        joinToken: joinToken("N"),
      }),
    );

    expect(
      await expectRpcError(
        joinRoomCall(
          selectedClient,
          { ...room, joinToken: joinToken("N") },
          { memberToken: memberToken("b"), displayName: selected.name },
        ),
      ),
    ).toContain("invalid_token");

    const groupId = await createKeyedGroup({
      owner: host,
      accepted: [outsider],
      name: "Grupo com exclusao",
    });
    await rpcOk(hostClient, "remove_member", {
      p_group_id: groupId,
      p_user_id: outsider.id,
    });
    await (await createE2eeActor(host)).rotate(groupId);
    const excluded = await createArgs(host, [], { kind: "existing", groupId });
    await createRoom(hostClient, excluded.args);
    expect(
      await expectRpcError(
        joinRoomCall(outsiderClient, excluded, { memberToken: memberToken("c"), displayName: outsider.name }),
      ),
    ).toContain("member_excluded");
    const stillAlone = await readHostRoom(hostClient, excluded.roomId);
    expect(stillAlone.room.participants).toHaveLength(1);
  });

  it("never reuses the ordinal of a removed participant", async () => {
    const room = await createArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const guest = await joinRoom(anonClient, room, memberToken("d"), "Bia");
    expect(guest.room.participants.find((p) => p.id === guest.room.selfParticipantId)?.ordinal).toBe(1);

    await sealedRoomView(
      removeParticipantCall(hostClient, args.p_room_id, {
        participantId: guest.room.selfParticipantId,
        revision: created.room.revision + 1,
        joinToken: joinToken("R"),
      }),
    );

    const rotated = { ...room, joinToken: joinToken("R") };
    const replacement = await joinRoom(anonClient, rotated, memberToken("e"), "Caio");
    const account = await joinRoom(selectedClient, rotated, memberToken("f"), selected.name);
    const ordinals = account.room.participants.map((p) => p.ordinal);
    expect(new Set(ordinals).size).toBe(ordinals.length);
    expect(replacement.room.participants.find((p) => p.id === replacement.room.selfParticipantId)?.ordinal).toBe(2);
    expect(account.room.participants.find((p) => p.id === account.room.selfParticipantId)?.ordinal).toBe(3);
    expect(account.room.participants.filter((p) => !p.removed)).toHaveLength(3);
  });

  it("keeps one active row when the same account joins twice at once", async () => {
    const { args, roomKey } = await createArgs(host);
    await createRoom(hostClient, args);
    const firstPerson = await roomPersonArgs(args.p_room_id, roomKey, selected.name);
    const secondPerson = await roomPersonArgs(args.p_room_id, roomKey, selected.name);
    const [first, second] = await Promise.all([
      selectedClient.rpc("join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: memberToken("g"),
        ...firstPerson,
      }),
      selectedClient.rpc("join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: memberToken("h"),
        ...secondPerson,
      }),
    ]);
    const succeeded = [first, second].filter((result) => !result.error);
    expect(succeeded.length).toBeGreaterThan(0);

    const rows = await queryRows<{ count: number }>(
      "select count(*)::int as count from public.assignment_room_participants where room_id = $1 and user_id = $2 and removed_at is null",
      [args.p_room_id, selected.id],
    );
    expect(rows[0].count).toBe(1);
  });

  it("applies the fifty-participant cap to account joins too", async () => {
    const slots = Array.from({ length: 49 }, (_, index) => ({
      id: crypto.randomUUID(),
      displayName: `Convidado ${index}`,
      userId: null,
    }));
    const room = await createArgs(host, slots);
    await createRoom(hostClient, room.args);
    expect(
      await expectRpcError(
        joinRoomCall(selectedClient, room, { memberToken: memberToken("i"), displayName: selected.name }),
      ),
    ).toContain("too_many_participants");
  });

  it("keeps capabilities room-bound and rejects expired access opaquely", async () => {
    const roomA = await createArgs(host);
    const roomB = await createArgs(host);
    await createRoom(hostClient, roomA.args);
    await createRoom(hostClient, roomB.args);
    const token = memberToken("H");
    await joinRoom(anonClient, roomA, token, "Bia");

    expect(await expectRpcError(readRoomCall(anonClient, roomB.roomId, token))).toContain("invalid_token");

    await withPg(async (db) => {
      await db.query(
        "update guest_credentials.assignment_room_members set expires_at = now() - interval '1 second' where room_id = $1",
        [roomA.roomId],
      );
    });
    for (const name of ["get_assignment_room", "refresh_assignment_room_member"] as const) {
      expect(
        await expectRpcError(
          anonClient.rpc(name, {
            p_room_id: roomA.roomId,
            p_member_token: token,
          }),
        ),
      ).toContain("invalid_token");
    }
  });

  it("refreshes valid access and removal revokes it while rotating room credentials", async () => {
    const room = await createArgs(host);
    const { args } = room;
    await createRoom(hostClient, args);
    const token = memberToken("I");
    const joined = await joinRoom(anonClient, room, token, "Caio");
    const refreshed = await sealedRoomView(
      anonClient.rpc("refresh_assignment_room_member", { p_room_id: args.p_room_id, p_member_token: token }),
    );
    expect(refreshed.room.selfParticipantId).toBe(joined.room.selfParticipantId);

    const hostView = await readHostRoom(hostClient, args.p_room_id);
    const removed = await sealedRoomView(
      removeParticipantCall(hostClient, args.p_room_id, {
        participantId: joined.room.selfParticipantId,
        revision: hostView.room.revision,
        joinToken: joinToken("J"),
      }),
    );
    expect(removed.room.topic).not.toBe(joined.room.topic);
    expect(removed.room.participants.find((p) => p.id === joined.room.selfParticipantId)?.removed).toBe(true);

    for (const name of ["get_assignment_room", "refresh_assignment_room_member"] as const) {
      expect(
        await expectRpcError(
          anonClient.rpc(name, {
            p_room_id: args.p_room_id,
            p_member_token: token,
          }),
        ),
      ).toContain("invalid_token");
    }
    expect(
      await expectRpcError(
        joinRoomCall(anonClient, { ...room, joinToken: joinToken("J") }, { memberToken: token, displayName: "Caio" }),
      ),
    ).toContain("invalid_token");
  });

  it("enforces the fifty-participant cap with a stable error", async () => {
    const slots = Array.from({ length: 49 }, (_, index) => ({
      id: crypto.randomUUID(),
      displayName: `Convidado ${index}`,
      userId: null,
    }));
    const room = await createArgs(host, slots);
    await createRoom(hostClient, room.args);
    expect(
      await expectRpcError(joinRoomCall(anonClient, room, { memberToken: memberToken("K"), displayName: "Excedente" })),
    ).toContain("too_many_participants");
  });

  it("cancels once and invalidates member reads", async () => {
    const room = await createArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const token = memberToken("L");
    await joinRoom(anonClient, room, token, "Dani");
    const current = await readHostRoom(hostClient, args.p_room_id);
    const cancelled = await sealedRoomView(cancelRoomCall(hostClient, args.p_room_id, current.room.revision));
    expect(cancelled.room.status).toBe("cancelled");
    expect(cancelled.room.revision).toBeGreaterThan(created.room.revision);
    expect(await expectRpcError(readRoomCall(anonClient, args.p_room_id, token))).toContain("invalid_token");
  });

  it("serializes a queued member retry against removal", async () => {
    const room = await createArgs(host);
    const { args, roomKey } = room;
    await createRoom(hostClient, args);
    const token = memberToken("M");
    const joined = await joinRoom(anonClient, room, token, "Eva");
    const current = await readHostRoom(hostClient, args.p_room_id);

    const retryPerson = await roomPersonArgs(args.p_room_id, roomKey, "Eva");
    const race = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      { roomId: args.p_room_id, queryContains: ["remove_assignment_room_participant", "join_assignment_room"] },
      async () => {
        const remove = removeParticipantCall(hostClient, args.p_room_id, {
          participantId: joined.room.selfParticipantId,
          revision: current.room.revision,
          joinToken: joinToken("N"),
        });
        const retry = anonClient.rpc("join_assignment_room", {
          p_room_id: args.p_room_id,
          p_join_token: args.p_join_token,
          p_member_token: token,
          ...retryPerson,
        });
        return Promise.all([remove, retry]);
      },
    );

    expect(race.contention.observed).toBe(true);
    expect(race.result[0].error).toBeNull();
    if (race.result[1].error) {
      expect(race.result[1].error.message).toContain("invalid_token");
    }
    expect(await expectRpcError(readRoomCall(anonClient, args.p_room_id, token))).toContain("invalid_token");
  });

  it("serializes a queued refresh against removal", async () => {
    const room = await createArgs(host);
    const { args } = room;
    await createRoom(hostClient, args);
    const token = memberToken("O");
    const joined = await joinRoom(anonClient, room, token, "Fê");
    const current = await readHostRoom(hostClient, args.p_room_id);

    const race = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      {
        roomId: args.p_room_id,
        queryContains: ["remove_assignment_room_participant", "refresh_assignment_room_member"],
      },
      async () => {
        const remove = removeParticipantCall(hostClient, args.p_room_id, {
          participantId: joined.room.selfParticipantId,
          revision: current.room.revision,
          joinToken: joinToken("P"),
        });
        const refresh = anonClient.rpc("refresh_assignment_room_member", {
          p_room_id: args.p_room_id,
          p_member_token: token,
        });
        return Promise.all([remove, refresh]);
      },
    );

    expect(race.contention.observed).toBe(true);
    expect(race.result[0].error).toBeNull();
    if (race.result[1].error) {
      expect(race.result[1].error.message).toContain("invalid_token");
    }
    expect(await expectRpcError(readRoomCall(anonClient, args.p_room_id, token))).toContain("invalid_token");
  });
});

function openGuestRoom(host: E2eeActor, hostName: string) {
  return openActorRoom(host, {
    hostName,
    groupTarget: { kind: "new", name: HEADER.title },
    header: HEADER,
    items: ITEMS,
  });
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room guest capabilities", () => {
  it("keeps anonymous joiners out of the keyed group and gives same-name guests their own bill slots", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const anon = anonymousVisitor();
    const room = await openGuestRoom(host, ana.name);
    const first = await room.join(anon, "Alex");
    const second = await room.join(anon, "Alex");
    await room.claim(
      0,
      [room.hostParticipantId, first.participantId, second.participantId].map((participantId) => ({
        participantId,
        ticks: 40_000,
      })),
    );
    const prepared = await host.prepareRoomFinalize(hostPays(room, await room.close(), 4_000));
    const guestIds = prepared.money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : []));
    expect(new Set(guestIds).size).toBe(2);
    const { ack } = await prepared.send();

    const metadata = await readFixtureMetadata(host.client, ack.groupId);
    expect(metadata.members.map(({ userId }) => userId)).toEqual([host.userId]);
    for (const [slot, index] of [
      [first, 1],
      [second, 2],
    ] as const) {
      const seen = await readActorRoomBill(anon, {
        roomId: room.roomId,
        roomKey: room.roomKey,
        memberToken: slot.memberToken,
      });
      expect(
        seen.participantIndexes.find(({ roomParticipantId }) => roomParticipantId === slot.participantId)?.index,
      ).toBe(index);
      expect(seen.bill.participants.filter(({ isGuest }) => isGuest).map(({ displayName }) => displayName)).toEqual([
        "Alex",
        "Alex 2",
      ]);
      for (const identifier of [ack.groupId, ...guestIds]) expect(JSON.stringify(seen)).not.toContain(identifier);
    }
  });

  it("retires removed, cross-room, expired and cancelled capabilities from the bill", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, claimer] = await Promise.all([ana, carla].map(createE2eeActor));
    const anon = anonymousVisitor();
    const room = await openGuestRoom(host, ana.name);
    const kept = await room.join(anon, "Bia");
    const removed = await room.join(anon, "Caio");
    const removedView = await sealedRoomView(
      removeParticipantCall(host.client, room.roomId, {
        participantId: removed.participantId,
        revision: room.snapshot().revision,
        joinToken: joinToken("R"),
      }),
    );
    room.track(await openSealedRoomView(removedView, await importAeadKey(room.roomKey)));
    await room.claim(
      0,
      [room.hostParticipantId, kept.participantId].map((participantId) => ({ participantId, ticks: 60_000 })),
    );
    await (await host.prepareRoomFinalize(hostPays(room, await room.close(), 4_000))).send();
    const read = (roomId: string, memberToken: string) =>
      readActorRoomBill(anon, { roomId, roomKey: room.roomKey, memberToken });

    expect(
      (await read(room.roomId, kept.memberToken)).participantIndexes.map(({ roomParticipantId }) => roomParticipantId),
    ).toEqual([room.hostParticipantId, kept.participantId]);
    await expect(read(room.roomId, removed.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
    const other = await openGuestRoom(host, ana.name);
    const stray = await other.join(anon, "Dani");
    await expect(read(other.roomId, kept.memberToken)).rejects.toMatchObject({ code: "invalid_token" });

    await withPg((db) =>
      db.query(
        "update guest_credentials.assignment_room_members set expires_at = now() - interval '1 second' where room_id = $1",
        [room.roomId],
      ),
    );
    await expect(read(room.roomId, kept.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
    expect(
      await expectRpcError(
        claimer.client.rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: room.roomId,
          p_member_token: kept.memberToken,
        }),
      ),
    ).toBe("invalid_token");

    const cancelledView = await sealedRoomView(cancelRoomCall(host.client, other.roomId, other.snapshot().revision));
    other.track(await openSealedRoomView(cancelledView, await importAeadKey(other.roomKey)));
    await expect(read(other.roomId, stray.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
  });
});
