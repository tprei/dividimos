import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { readFixtureMetadata } from "@/test/chat-fixture";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { AssignmentRoomView } from "@/rooms/domain/room";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import {
  anonymousVisitor,
  openActorRoom,
  prepareActorKeyedRoom,
  readActorRoomBill,
} from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

type Client = SupabaseClient<Database>;
type CreateArgs =
  Database["public"]["Functions"]["create_assignment_room"]["Args"];

type RoomView = SealedRoomView;

interface PreparedRoom {
  args: CreateArgs;
  roomKey: Uint8Array;
}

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
];

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(fill: string): string {
  return `armm1_${fill.repeat(43)}`;
}

async function createArgs(
  host: TestUser,
  extraParticipants: CreateAssignmentRoomInput["participants"] = [],
  groupTarget: CreateAssignmentRoomInput["groupTarget"] = {
    kind: "new",
    name: "Conta compartilhada",
  }
): Promise<PreparedRoom> {
  const prepared = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget,
    header: HEADER,
    items: ITEMS,
    participants: [
      { id: crypto.randomUUID(), displayName: host.name, userId: host.id },
      ...extraParticipants,
    ],
  });
  return { args: prepared.args, roomKey: prepared.roomKey };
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

async function createRoom(client: Client, args: CreateArgs): Promise<RoomView> {
  return rpcDecoded(client, "create_assignment_room", args, decodeSealedRoomView);
}

async function personArgs(roomId: string, roomKey: Uint8Array, displayName: string) {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key: await importAeadKey(roomKey),
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { p_participant_id: participantId, p_person_ct: toPgBytea(person) };
}

async function joinRoom(
  client: Client,
  roomId: string,
  join: string,
  roomKey: Uint8Array,
  member: string,
  displayName: string
): Promise<RoomView> {
  return rpcDecoded(
    client,
    "join_assignment_room",
    {
      p_room_id: roomId,
      p_join_token: join,
      p_member_token: member,
      ...(await personArgs(roomId, roomKey, displayName)),
    },
    decodeSealedRoomView
  );
}

async function openRoom(view: RoomView, roomKey: Uint8Array): Promise<AssignmentRoomView> {
  return openSealedRoomView(view, await importAeadKey(roomKey));
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment room guest capabilities",
  () => {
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
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
    });

    it("joins anonymously without creating group membership", async () => {
      const { args, roomKey } = await createArgs(host);
      await createRoom(hostClient, args);
      const before = await withPg(async (db) => {
        const result = await db.query(
          "select (select count(*) from public.group_members)::int as members, " +
            "(select count(*) from public.groups)::int as groups"
        );
        return result.rows[0];
      });

      const view = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("B"),
        "Convidada"
      );

      expect(view.role).toBe("participant");
      expect((await openRoom(view, roomKey)).room.participants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: view.room.selfParticipantId,
            ordinal: 1,
            displayName: "Convidada",
            removed: false,
          }),
        ])
      );
      const after = await withPg(async (db) => {
        const result = await db.query(
          "select (select count(*) from public.group_members)::int as members, " +
            "(select count(*) from public.groups)::int as groups"
        );
        return result.rows[0];
      });
      expect(after).toEqual(before);
    });

    it("keeps same-name guests distinct and retries by member capability after rotation", async () => {
      const { args, roomKey } = await createArgs(host);
      const created = await createRoom(hostClient, args);
      const firstToken = memberToken("C");
      const secondToken = memberToken("D");
      const first = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        firstToken,
        "Alex"
      );
      const second = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        secondToken,
        "Alex"
      );
      expect(first.room.selfParticipantId).not.toBe(
        second.room.selfParticipantId
      );
      expect(
        (await openRoom(second, roomKey)).room.participants.filter(
          (p) => p.displayName === "Alex"
        )
      ).toHaveLength(2);

      await rpc(hostClient, "rotate_assignment_room_join", {
        p_room_id: args.p_room_id,
        p_join_token: joinToken("E"),
      });
      const retry = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        firstToken,
        "Changed"
      );
      expect(retry.room.selfParticipantId).toBe(first.room.selfParticipantId);
      expect(
        (await openRoom(retry, roomKey)).room.participants.find(
          (p) => p.id === first.room.selfParticipantId
        )?.displayName
      ).toBe("Alex");
      expect(created.room.topic).toBe(retry.room.topic);
    });

    it("keeps a preseeded account on its own row and admits a new account holder", async () => {
      const selectedId = crypto.randomUUID();
      const { args, roomKey } = await createArgs(host, [
        { id: selectedId, displayName: selected.name, userId: selected.id },
      ]);
      await createRoom(hostClient, args);

      const view = await joinRoom(
        selectedClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("F"),
        selected.name
      );
      expect(view.room.selfParticipantId).toBe(selectedId);

      // The invitation is the authorization. The joiner seals its own profile name.
      const joined = await joinRoom(
        outsiderClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("G"),
        outsider.name
      );
      expect(joined.role).toBe("participant");
      expect(joined).not.toHaveProperty("groupTarget");
      expect(joined).not.toHaveProperty("participantRefs");
      expect(joined.room.selfParticipantId).not.toBe(selectedId);
      const admitted = (await openRoom(joined, roomKey)).room.participants.find(
        (p) => p.id === joined.room.selfParticipantId
      );
      expect(admitted?.displayName).toBe(outsider.name);
      expect(admitted?.isGuest).toBe(false);

      const retry = await joinRoom(
        outsiderClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("G"),
        "Outro nome"
      );
      expect(retry.room.selfParticipantId).toBe(joined.room.selfParticipantId);
      expect(retry.room.participants).toHaveLength(3);

      const hostView = await rpc<RoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      expect(hostView.role).toBe("host");
      expect(
        hostView.room.participants.filter((p) => !p.removed)
      ).toHaveLength(3);
    });

    it("refuses a removed account and an account excluded from the group", async () => {
      const { args, roomKey } = await createArgs(host);
      const created = await createRoom(hostClient, args);
      const joined = await joinRoom(
        selectedClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("a"),
        selected.name
      );
      await rpc<RoomView>(hostClient, "remove_assignment_room_participant", {
        p_room_id: args.p_room_id,
        p_participant_id: joined.room.selfParticipantId,
        p_expected_revision: created.room.revision + 1,
        p_join_token: joinToken("N"),
      });

      expect(
        await expectRpcError(
          selectedClient.rpc("join_assignment_room", {
            p_room_id: args.p_room_id,
            p_join_token: joinToken("N"),
            p_member_token: memberToken("b"),
            ...(await personArgs(args.p_room_id, roomKey, selected.name)),
          })
        )
      ).toContain("invalid_token");

      const groupId = await createKeyedGroup({
        owner: host,
        accepted: [outsider],
        name: "Grupo com exclusao",
      });
      await rpc<unknown>(hostClient, "remove_member", {
        p_group_id: groupId,
        p_user_id: outsider.id,
      });
      await (await createE2eeActor(host)).rotate(groupId);
      const { args: excludedRoom, roomKey: excludedKey } = await createArgs(host, [], {
        kind: "existing",
        groupId,
      });
      await createRoom(hostClient, excludedRoom);
      expect(
        await expectRpcError(
          outsiderClient.rpc("join_assignment_room", {
            p_room_id: excludedRoom.p_room_id,
            p_join_token: excludedRoom.p_join_token,
            p_member_token: memberToken("c"),
            ...(await personArgs(excludedRoom.p_room_id, excludedKey, outsider.name)),
          })
        )
      ).toContain("member_excluded");
      const stillAlone = await rpc<RoomView>(
        hostClient,
        "get_assignment_room",
        { p_room_id: excludedRoom.p_room_id, p_member_token: null }
      );
      expect(stillAlone.room.participants).toHaveLength(1);
    });

    it("never reuses the ordinal of a removed participant", async () => {
      const { args, roomKey } = await createArgs(host);
      const created = await createRoom(hostClient, args);
      const guest = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        memberToken("d"),
        "Bia"
      );
      expect(
        guest.room.participants.find(
          (p) => p.id === guest.room.selfParticipantId
        )?.ordinal
      ).toBe(1);

      await rpc<RoomView>(hostClient, "remove_assignment_room_participant", {
        p_room_id: args.p_room_id,
        p_participant_id: guest.room.selfParticipantId,
        p_expected_revision: created.room.revision + 1,
        p_join_token: joinToken("R"),
      });

      const replacement = await joinRoom(
        anonClient,
        args.p_room_id,
        joinToken("R"),
        roomKey,
        memberToken("e"),
        "Caio"
      );
      const account = await joinRoom(
        selectedClient,
        args.p_room_id,
        joinToken("R"),
        roomKey,
        memberToken("f"),
        selected.name
      );
      const ordinals = account.room.participants.map((p) => p.ordinal);
      expect(new Set(ordinals).size).toBe(ordinals.length);
      expect(
        replacement.room.participants.find(
          (p) => p.id === replacement.room.selfParticipantId
        )?.ordinal
      ).toBe(2);
      expect(
        account.room.participants.find(
          (p) => p.id === account.room.selfParticipantId
        )?.ordinal
      ).toBe(3);
      expect(
        account.room.participants.filter((p) => !p.removed)
      ).toHaveLength(3);
    });

    it("keeps one active row when the same account joins twice at once", async () => {
      const { args, roomKey } = await createArgs(host);
      await createRoom(hostClient, args);
      const firstPerson = await personArgs(args.p_room_id, roomKey, selected.name);
      const secondPerson = await personArgs(args.p_room_id, roomKey, selected.name);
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

      const rows = await withPg(async (db) => {
        const result = await db.query<{ count: number }>(
          "select count(*)::int as count from public.assignment_room_participants where room_id = $1 and user_id = $2 and removed_at is null",
          [args.p_room_id, selected.id]
        );
        return result.rows[0].count;
      });
      expect(rows).toBe(1);
    });

    it("applies the fifty-participant cap to account joins too", async () => {
      const slots = Array.from({ length: 49 }, (_, index) => ({
        id: crypto.randomUUID(),
        displayName: `Convidado ${index}`,
        userId: null,
      }));
      const { args, roomKey } = await createArgs(host, slots);
      await createRoom(hostClient, args);
      expect(
        await expectRpcError(
          selectedClient.rpc("join_assignment_room", {
            p_room_id: args.p_room_id,
            p_join_token: args.p_join_token,
            p_member_token: memberToken("i"),
            ...(await personArgs(args.p_room_id, roomKey, selected.name)),
          })
        )
      ).toContain("too_many_participants");
    });

    it("keeps capabilities room-bound and rejects expired access opaquely", async () => {
      const { args: roomA, roomKey: roomAKey } = await createArgs(host);
      const { args: roomB } = await createArgs(host);
      await createRoom(hostClient, roomA);
      await createRoom(hostClient, roomB);
      const token = memberToken("H");
      await joinRoom(
        anonClient,
        roomA.p_room_id,
        roomA.p_join_token,
        roomAKey,
        token,
        "Bia"
      );

      expect(
        await expectRpcError(
          anonClient.rpc("get_assignment_room", {
            p_room_id: roomB.p_room_id,
            p_member_token: token,
          })
        )
      ).toContain("invalid_token");

      await withPg(async (db) => {
        await db.query(
          "update guest_credentials.assignment_room_members set expires_at = now() - interval '1 second' where room_id = $1",
          [roomA.p_room_id]
        );
      });
      for (const name of [
        "get_assignment_room",
        "refresh_assignment_room_member",
      ] as const) {
        expect(
          await expectRpcError(
            anonClient.rpc(name, {
              p_room_id: roomA.p_room_id,
              p_member_token: token,
            })
          )
        ).toContain("invalid_token");
      }
    });

    it("refreshes valid access and removal revokes it while rotating room credentials", async () => {
      const { args, roomKey } = await createArgs(host);
      await createRoom(hostClient, args);
      const token = memberToken("I");
      const joined = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        token,
        "Caio"
      );
      const refreshed = await rpc<RoomView>(
        anonClient,
        "refresh_assignment_room_member",
        { p_room_id: args.p_room_id, p_member_token: token }
      );
      expect(refreshed.room.selfParticipantId).toBe(
        joined.room.selfParticipantId
      );

      const hostView = await rpc<RoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      const removed = await rpc<RoomView>(
        hostClient,
        "remove_assignment_room_participant",
        {
          p_room_id: args.p_room_id,
          p_participant_id: joined.room.selfParticipantId,
          p_expected_revision: hostView.room.revision,
          p_join_token: joinToken("J"),
        }
      );
      expect(removed.room.topic).not.toBe(joined.room.topic);
      expect(
        removed.room.participants.find(
          (p) => p.id === joined.room.selfParticipantId
        )?.removed
      ).toBe(true);

      for (const name of [
        "get_assignment_room",
        "refresh_assignment_room_member",
      ] as const) {
        expect(
          await expectRpcError(
            anonClient.rpc(name, {
              p_room_id: args.p_room_id,
              p_member_token: token,
            })
          )
        ).toContain("invalid_token");
      }
      expect(
        await expectRpcError(
          anonClient.rpc("join_assignment_room", {
            p_room_id: args.p_room_id,
            p_join_token: joinToken("J"),
            p_member_token: token,
            ...(await personArgs(args.p_room_id, roomKey, "Caio")),
          })
        )
      ).toContain("invalid_token");
    });

    it("enforces the fifty-participant cap with a stable error", async () => {
      const slots = Array.from({ length: 49 }, (_, index) => ({
        id: crypto.randomUUID(),
        displayName: `Convidado ${index}`,
        userId: null,
      }));
      const { args, roomKey } = await createArgs(host, slots);
      await createRoom(hostClient, args);
      expect(
        await expectRpcError(
          anonClient.rpc("join_assignment_room", {
            p_room_id: args.p_room_id,
            p_join_token: args.p_join_token,
            p_member_token: memberToken("K"),
            ...(await personArgs(args.p_room_id, roomKey, "Excedente")),
          })
        )
      ).toContain("too_many_participants");
    });

    it("cancels once and invalidates member reads", async () => {
      const { args, roomKey } = await createArgs(host);
      const created = await createRoom(hostClient, args);
      const token = memberToken("L");
      await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        token,
        "Dani"
      );
      const current = await rpc<RoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      const cancelled = await rpc<RoomView>(
        hostClient,
        "cancel_assignment_room",
        {
          p_room_id: args.p_room_id,
          p_expected_revision: current.room.revision,
        }
      );
      expect(cancelled.room.status).toBe("cancelled");
      expect(cancelled.room.revision).toBeGreaterThan(created.room.revision);
      expect(
        await expectRpcError(
          anonClient.rpc("get_assignment_room", {
            p_room_id: args.p_room_id,
            p_member_token: token,
          })
        )
      ).toContain("invalid_token");
    });

    it("serializes a queued member retry against removal", async () => {
      const { args, roomKey } = await createArgs(host);
      await createRoom(hostClient, args);
      const token = memberToken("M");
      const joined = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        token,
        "Eva"
      );
      const current = await rpc<RoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });

      const retryPerson = await personArgs(args.p_room_id, roomKey, "Eva");
      const race = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql:
            "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: [
            "remove_assignment_room_participant",
            "join_assignment_room",
          ],
          expectedRacers: 2,
        },
        async () => {
          const remove = hostClient.rpc("remove_assignment_room_participant", {
            p_room_id: args.p_room_id,
            p_participant_id: joined.room.selfParticipantId,
            p_expected_revision: current.room.revision,
            p_join_token: joinToken("N"),
          });
          const retry = anonClient.rpc("join_assignment_room", {
            p_room_id: args.p_room_id,
            p_join_token: args.p_join_token,
            p_member_token: token,
            ...retryPerson,
          });
          return Promise.all([remove, retry]);
        }
      );

      expect(race.contention.observed).toBe(true);
      expect(race.result[0].error).toBeNull();
      if (race.result[1].error) {
        expect(race.result[1].error.message).toContain("invalid_token");
      }
      expect(
        await expectRpcError(
          anonClient.rpc("get_assignment_room", {
            p_room_id: args.p_room_id,
            p_member_token: token,
          })
        )
      ).toContain("invalid_token");
    });

    it("serializes a queued refresh against removal", async () => {
      const { args, roomKey } = await createArgs(host);
      await createRoom(hostClient, args);
      const token = memberToken("O");
      const joined = await joinRoom(
        anonClient,
        args.p_room_id,
        args.p_join_token,
        roomKey,
        token,
        "Fê"
      );
      const current = await rpc<RoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });

      const race = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql:
            "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: [
            "remove_assignment_room_participant",
            "refresh_assignment_room_member",
          ],
          expectedRacers: 2,
        },
        async () => {
          const remove = hostClient.rpc("remove_assignment_room_participant", {
            p_room_id: args.p_room_id,
            p_participant_id: joined.room.selfParticipantId,
            p_expected_revision: current.room.revision,
            p_join_token: joinToken("P"),
          });
          const refresh = anonClient.rpc("refresh_assignment_room_member", {
            p_room_id: args.p_room_id,
            p_member_token: token,
          });
          return Promise.all([remove, refresh]);
        }
      );

      expect(race.contention.observed).toBe(true);
      expect(race.result[0].error).toBeNull();
      if (race.result[1].error) {
        expect(race.result[1].error.message).toContain("invalid_token");
      }
      expect(
        await expectRpcError(
          anonClient.rpc("get_assignment_room", {
            p_room_id: args.p_room_id,
            p_member_token: token,
          })
        )
      ).toContain("invalid_token");
    });
  }
);

function openGuestRoom(host: E2eeActor, hostName: string) {
  return openActorRoom(host, { hostName, groupTarget: { kind: "new", name: HEADER.title }, header: HEADER, items: ITEMS });
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room guest capabilities", () => {
  it("keeps anonymous joiners out of the keyed group and gives same-name guests their own bill slots", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const anon = anonymousVisitor();
    const room = await openGuestRoom(host, ana.name);
    const first = await room.join(anon, "Alex");
    const second = await room.join(anon, "Alex");
    await room.claim(0, [room.hostParticipantId, first.participantId, second.participantId]
      .map((participantId) => ({ participantId, ticks: 40_000 })));
    const prepared = await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
    });
    const guestIds = prepared.money.participants.flatMap((p) => p.kind === "guest" ? [p.guestId] : []);
    expect(new Set(guestIds).size).toBe(2);
    const { ack } = await prepared.send();

    const metadata = await readFixtureMetadata(host.client, ack.groupId);
    expect(metadata.members.map(({ userId }) => userId)).toEqual([host.userId]);
    for (const [slot, index] of [[first, 1], [second, 2]] as const) {
      const seen = await readActorRoomBill(anon, { roomId: room.roomId, roomKey: room.roomKey, memberToken: slot.memberToken });
      expect(seen.participantIndexes.find(({ roomParticipantId }) => roomParticipantId === slot.participantId)?.index).toBe(index);
      expect(seen.bill.participants.filter(({ isGuest }) => isGuest).map(({ displayName }) => displayName)).toEqual(["Alex", "Alex"]);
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
    const removedView = actorRpcValue(await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId, p_participant_id: removed.participantId,
      p_expected_revision: room.snapshot().revision, p_join_token: joinToken("R"),
    }), decodeSealedRoomView);
    room.track(await openSealedRoomView(removedView, await importAeadKey(room.roomKey)));
    await room.claim(0, [room.hostParticipantId, kept.participantId].map((participantId) => ({ participantId, ticks: 60_000 })));
    await (await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
    })).send();
    const read = (roomId: string, memberToken: string) => readActorRoomBill(anon, { roomId, roomKey: room.roomKey, memberToken });

    expect((await read(room.roomId, kept.memberToken)).participantIndexes.map(({ roomParticipantId }) => roomParticipantId))
      .toEqual([room.hostParticipantId, kept.participantId]);
    await expect(read(room.roomId, removed.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
    const other = await openGuestRoom(host, ana.name);
    const stray = await other.join(anon, "Dani");
    await expect(read(other.roomId, kept.memberToken)).rejects.toMatchObject({ code: "invalid_token" });

    await withPg((db) => db.query(
      "update guest_credentials.assignment_room_members set expires_at = now() - interval '1 second' where room_id = $1",
      [room.roomId],
    ));
    await expect(read(room.roomId, kept.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
    expect(await expectRpcError(claimer.client.rpc("redeem_assignment_room_ledger_guest", {
      p_room_id: room.roomId, p_member_token: kept.memberToken,
    }))).toBe("invalid_token");

    const cancelledView = actorRpcValue(await host.client.rpc("cancel_assignment_room", {
      p_room_id: other.roomId, p_expected_revision: other.snapshot().revision,
    }), decodeSealedRoomView);
    other.track(await openSealedRoomView(cancelledView, await importAeadKey(other.roomKey)));
    await expect(read(other.roomId, stray.memberToken)).rejects.toMatchObject({ code: "invalid_token" });
  });
});
