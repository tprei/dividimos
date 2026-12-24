import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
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
  {
    description: "Molho grátis",
    quantityMilliunits: 1_000,
    unitPriceCents: 0,
    totalPriceCents: 0,
    splitMode: "per_unit",
  },
];

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(fill: string): string {
  return `armm1_${fill.repeat(43)}`;
}

async function roomArgs(host: TestUser): Promise<PreparedRoom> {
  const { args, roomKey } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget: { kind: "new", name: "Conta compartilhada" },
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  return { args, roomKey };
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

async function createRoom(client: Client, args: CreateArgs): Promise<SealedRoomView> {
  return rpc<SealedRoomView>(client, "create_assignment_room", args);
}

async function joinRoom(
  client: Client,
  args: CreateArgs,
  roomKey: Uint8Array,
  token: string,
  name: string
): Promise<SealedRoomView> {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId: args.p_room_id,
    slotId: participantId,
    key: await importAeadKey(roomKey),
    person: { v: 1, displayName: name, avatarUrl: null },
  });
  return rpc<SealedRoomView>(client, "join_assignment_room", {
    p_room_id: args.p_room_id,
    p_join_token: args.p_join_token,
    p_member_token: token,
    p_participant_id: participantId,
    p_person_ct: toPgBytea(person),
  });
}

async function setClaim(
  client: Client,
  roomId: string,
  member: string | null,
  itemId: string,
  participantId: string,
  itemRevision: number,
  ticks: number
): Promise<SealedRoomView> {
  return rpc<SealedRoomView>(client, "set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: member,
    p_item_id: itemId,
    p_participant_id: participantId,
    p_expected_item_revision: itemRevision,
    p_ticks: ticks,
  });
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment room claims and closing",
  () => {
    let host: TestUser;
    let hostClient: Client;
    let anonClient: Client;

    beforeAll(async () => {
      [host] = await createTestUsers(1);
      hostClient = authenticateAs(host);
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
    });

    it("uses absolute ticks, item revisions, and self-only guest writes", async () => {
      const { args, roomKey } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const token = memberToken("B");
      const guest = await joinRoom(anonClient, args, roomKey, token, "Bia");
      const item = guest.room.items[0];
      const hostId = created.room.selfParticipantId;
      const guestId = guest.room.selfParticipantId;

      const claimed = await setClaim(
        anonClient,
        args.p_room_id,
        token,
        item.id,
        guestId,
        item.revision,
        60_000
      );
      expect(claimed.room.status).toBe("open");
      expect(claimed.room.claims).toContainEqual({
        itemId: item.id,
        participantId: guestId,
        ticks: 60_000,
      });
      const changedRevision = claimed.room.items[0].revision;
      const changedRoomRevision = claimed.room.revision;

      const noOp = await setClaim(
        anonClient,
        args.p_room_id,
        token,
        item.id,
        guestId,
        item.revision,
        60_000
      );
      expect(noOp.room.items[0].revision).toBe(changedRevision);
      expect(noOp.room.revision).toBe(changedRoomRevision);

      expect(
        await expectRpcError(
          anonClient.rpc("set_assignment_room_claim", {
            p_room_id: args.p_room_id,
            p_member_token: token,
            p_item_id: item.id,
            p_participant_id: hostId,
            p_expected_item_revision: changedRevision,
            p_ticks: 1,
          })
        )
      ).toContain("not_a_member");

      const secondItem = noOp.room.items[1];
      const otherItemChange = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        secondItem.id,
        hostId,
        secondItem.revision,
        1
      );
      const corrected = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        item.id,
        guestId,
        changedRevision,
        120_000
      );
      expect(corrected.room.revision).toBeGreaterThan(
        otherItemChange.room.revision
      );
      expect(corrected.room.claims).toContainEqual({
        itemId: item.id,
        participantId: guestId,
        ticks: 120_000,
      });
      expect(
        await expectRpcError(
          hostClient.rpc("set_assignment_room_claim", {
            p_room_id: args.p_room_id,
            p_member_token: null as never,
            p_item_id: item.id,
            p_participant_id: hostId,
            p_expected_item_revision: corrected.room.items[0].revision,
            p_ticks: 1,
          })
        )
      ).toContain("item_unavailable");
    });

    it("requires exact quantity claims and closes only explicitly", async () => {
      const { args } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const hostId = created.room.selfParticipantId;
      const first = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        hostId,
        created.room.items[0].revision,
        120_000
      );
      expect(first.room.status).toBe("open");
      expect(
        await expectRpcError(
          hostClient.rpc("close_assignment_room", {
            p_room_id: args.p_room_id,
            p_expected_revision: first.room.revision,
          })
        )
      ).toContain("room_incomplete");

      const complete = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        first.room.items[1].id,
        hostId,
        first.room.items[1].revision,
        120_000
      );
      expect(complete.room.status).toBe("open");
      const closed = await rpc<SealedRoomView>(hostClient, "close_assignment_room", {
        p_room_id: args.p_room_id,
        p_expected_revision: complete.room.revision,
      });
      expect(closed.room.status).toBe("closed");

      const corrected = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        closed.room.items[0].id,
        hostId,
        closed.room.items[0].revision,
        119_999
      );
      expect(corrected.room.status).toBe("closed");
      const retried = await rpc<SealedRoomView>(hostClient, "close_assignment_room", {
        p_room_id: args.p_room_id,
        p_expected_revision: 1,
      });
      expect(retried.room.revision).toBe(corrected.room.revision);
    });

    it("rejects guest edits after close and all edits after cancellation", async () => {
      const { args, roomKey } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const token = memberToken("C");
      const guest = await joinRoom(anonClient, args, roomKey, token, "Caio");
      let view = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        120_000
      );
      view = await setClaim(
        hostClient,
        args.p_room_id,
        null,
        view.room.items[1].id,
        created.room.selfParticipantId,
        view.room.items[1].revision,
        120_000
      );
      const closed = await rpc<SealedRoomView>(hostClient, "close_assignment_room", {
        p_room_id: args.p_room_id,
        p_expected_revision: view.room.revision,
      });
      expect(
        await expectRpcError(
          anonClient.rpc("set_assignment_room_claim", {
            p_room_id: args.p_room_id,
            p_member_token: token,
            p_item_id: closed.room.items[0].id,
            p_participant_id: guest.room.selfParticipantId,
            p_expected_item_revision: closed.room.items[0].revision,
            p_ticks: 1,
          })
        )
      ).toContain("room_closed");

      const { args: cancelledArgs } = await roomArgs(host);
      const cancelledRoom = await createRoom(hostClient, cancelledArgs);
      await rpc(hostClient, "cancel_assignment_room", {
        p_room_id: cancelledArgs.p_room_id,
        p_expected_revision: cancelledRoom.room.revision,
      });
      expect(
        await expectRpcError(
          hostClient.rpc("set_assignment_room_claim", {
            p_room_id: cancelledArgs.p_room_id,
            p_member_token: null as never,
            p_item_id: cancelledRoom.room.items[0].id,
            p_participant_id: cancelledRoom.room.selfParticipantId,
            p_expected_item_revision: 1,
            p_ticks: 1,
          })
        )
      ).toContain("room_cancelled");
    });

    it("serializes contested claims on one item", async () => {
      const { args, roomKey } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const firstToken = memberToken("D");
      const secondToken = memberToken("E");
      const first = await joinRoom(anonClient, args, roomKey, firstToken, "Dani");
      const second = await joinRoom(anonClient, args, roomKey, secondToken, "Eli");
      const item = created.room.items[0];
      const race = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: ["set_assignment_room_claim", "set_assignment_room_claim"],
          expectedRacers: 2,
        },
        async () =>
          Promise.all([
            anonClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: firstToken,
              p_item_id: item.id,
              p_participant_id: first.room.selfParticipantId,
              p_expected_item_revision: item.revision,
              p_ticks: 120_000,
            }),
            anonClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: secondToken,
              p_item_id: item.id,
              p_participant_id: second.room.selfParticipantId,
              p_expected_item_revision: item.revision,
              p_ticks: 120_000,
            }),
          ])
      );
      expect(race.contention.observed).toBe(true);
      expect(race.result.filter((result) => result.error === null)).toHaveLength(1);
      const view = await rpc<SealedRoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      expect(
        view.room.claims
          .filter((claim) => claim.itemId === item.id)
          .reduce((sum, claim) => sum + claim.ticks, 0)
      ).toBe(120_000);
    });

    it("serializes release against claim and claim against closing", async () => {
      const { args, roomKey } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const firstToken = memberToken("F");
      const secondToken = memberToken("G");
      const first = await joinRoom(anonClient, args, roomKey, firstToken, "Fê");
      const second = await joinRoom(anonClient, args, roomKey, secondToken, "Gabi");
      const claimed = await setClaim(
        anonClient,
        args.p_room_id,
        firstToken,
        created.room.items[0].id,
        first.room.selfParticipantId,
        created.room.items[0].revision,
        120_000
      );
      const revision = claimed.room.items[0].revision;
      const releaseRace = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: ["set_assignment_room_claim", "set_assignment_room_claim"],
          expectedRacers: 2,
        },
        async () =>
          Promise.all([
            anonClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: firstToken,
              p_item_id: created.room.items[0].id,
              p_participant_id: first.room.selfParticipantId,
              p_expected_item_revision: revision,
              p_ticks: 0,
            }),
            anonClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: secondToken,
              p_item_id: created.room.items[0].id,
              p_participant_id: second.room.selfParticipantId,
              p_expected_item_revision: revision,
              p_ticks: 120_000,
            }),
          ])
      );
      expect(releaseRace.contention.observed).toBe(true);
      expect(
        releaseRace.result.filter((result) => result.error === null)
      ).toHaveLength(1);

      const current = await rpc<SealedRoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      const item = current.room.items[1];
      const closeRace = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: ["set_assignment_room_claim", "close_assignment_room"],
          expectedRacers: 2,
        },
        async () =>
          Promise.all([
            hostClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: null as never,
              p_item_id: item.id,
              p_participant_id: created.room.selfParticipantId,
              p_expected_item_revision: item.revision,
              p_ticks: 120_000,
            }),
            hostClient.rpc("close_assignment_room", {
              p_room_id: args.p_room_id,
              p_expected_revision: current.room.revision,
            }),
          ])
      );
      expect(closeRace.contention.observed).toBe(true);
      expect(closeRace.result[0].error).toBeNull();
      expect(closeRace.result[1].error?.message).toMatch(
        /room_incomplete|stale_version/
      );
      const final = await rpc<SealedRoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      expect(final.room.status).toBe("open");
    });

    it("keeps claim removal races coherent and rejects cross-room ids", async () => {
      const { args, roomKey } = await roomArgs(host);
      const created = await createRoom(hostClient, args);
      const token = memberToken("H");
      const guest = await joinRoom(anonClient, args, roomKey, token, "Helô");
      const { args: otherArgs } = await roomArgs(host);
      const other = await createRoom(hostClient, otherArgs);
      expect(
        await expectRpcError(
          hostClient.rpc("set_assignment_room_claim", {
            p_room_id: args.p_room_id,
            p_member_token: null as never,
            p_item_id: other.room.items[0].id,
            p_participant_id: guest.room.selfParticipantId,
            p_expected_item_revision: 1,
            p_ticks: 1,
          })
        )
      ).toContain("item_unavailable");

      const current = await rpc<SealedRoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      const race = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: [
            "set_assignment_room_claim",
            "remove_assignment_room_participant",
          ],
          expectedRacers: 2,
        },
        async () =>
          Promise.all([
            anonClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: token,
              p_item_id: created.room.items[0].id,
              p_participant_id: guest.room.selfParticipantId,
              p_expected_item_revision: created.room.items[0].revision,
              p_ticks: 120_000,
            }),
            hostClient.rpc("remove_assignment_room_participant", {
              p_room_id: args.p_room_id,
              p_participant_id: guest.room.selfParticipantId,
              p_expected_revision: current.room.revision,
              p_join_token: joinToken("I"),
            }),
          ])
      );
      expect(race.contention.observed).toBe(true);
      expect(race.result.filter((result) => result.error === null)).toHaveLength(1);
      const view = await rpc<SealedRoomView>(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      const removed = view.room.participants.find(
        (participant) => participant.id === guest.room.selfParticipantId
      );
      if (removed?.removed) {
        expect(
          view.room.claims.some(
            (claim) => claim.participantId === guest.room.selfParticipantId
          )
        ).toBe(false);
      }

      await withPg(async (db) => {
        await db.query(
          "update public.assignment_rooms set status = 'finalized', closed_at = clock_timestamp() where id = $1",
          [otherArgs.p_room_id]
        );
      });
      expect(
        await expectRpcError(
          hostClient.rpc("set_assignment_room_claim", {
            p_room_id: otherArgs.p_room_id,
            p_member_token: null as never,
            p_item_id: other.room.items[0].id,
            p_participant_id: other.room.selfParticipantId,
            p_expected_item_revision: 1,
            p_ticks: 1,
          })
        )
      ).toContain("room_closed");
    });
  }
);

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room claims and closing", () => {
  it("carries a guest's own claim into the signed bill and refuses every claim after finalize", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const anon = anonymousVisitor();
    const room = await openActorRoom(host, {
      hostName: ana.name, groupTarget: { kind: "new", name: HEADER.title }, header: HEADER, items: ITEMS.slice(0, 1),
    });
    const guest = await room.join(anon, "Bia");
    const guestClaim = (ticks: number) => {
      const [item] = room.snapshot().items;
      return anon.rpc("set_assignment_room_claim", {
        p_room_id: room.roomId, p_member_token: guest.memberToken, p_item_id: item.id,
        p_participant_id: guest.participantId, p_expected_item_revision: item.revision, p_ticks: ticks,
      });
    };
    const wire = actorRpcValue(await guestClaim(90_000), decodeSealedRoomView);
    room.track(await openSealedRoomView(wire, await importAeadKey(room.roomKey)));
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 30_000 }]);
    const closed = await room.close();
    expect(await expectRpcError(guestClaim(1))).toBe("room_closed");

    const prepared = await host.prepareRoomFinalize({
      view: closed, roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
    });
    expect(prepared.money.shares).toEqual([1_000, 3_000]);
    await prepared.send();
    expect((await readActorRoomBill(anon, { roomId: room.roomId, roomKey: room.roomKey, memberToken: guest.memberToken }))
      .shareOf(guest.participantId)).toBe(3_000);

    expect(await expectRpcError(guestClaim(120_000))).toBe("room_closed");
    await expect(room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]))
      .rejects.toMatchObject({ code: "room_closed" });
  });
});
