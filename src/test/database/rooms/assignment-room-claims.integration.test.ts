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
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import { raceOnRoomLock } from "@/test/db-race-barrier";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateRoomInput } from "@/rooms/domain/room";
import { hostPays, openActorRoom, prepareHostRoom, readActorRoomBill } from "@/test/e2ee-actor-room";
import {
  cancelRoomCall,
  claimCall,
  closeRoomCall,
  joinRoomCall,
  joinToken,
  memberToken,
  readRoomCall,
  removeParticipantCall,
  sealedRoomView,
  type CreateRoomArgs,
} from "@/test/room-rpc";

type Client = SupabaseClient<Database>;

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
  {
    description: "Molho grátis",
    quantityMilliunits: 1_000,
    unitPriceCents: 0,
    totalPriceCents: 0,
    splitMode: "per_unit",
  },
];

function roomArgs(host: TestUser) {
  return prepareHostRoom(host, {
    groupTarget: { kind: "new", name: "Conta compartilhada" },
    header: HEADER,
    items: ITEMS,
  });
}

function createRoom(client: Client, args: CreateRoomArgs): Promise<SealedRoomView> {
  return sealedRoomView(client.rpc("create_assignment_room", args));
}

function joinRoom(client: Client, room: Parameters<typeof joinRoomCall>[1], token: string, name: string) {
  return sealedRoomView(joinRoomCall(client, room, { memberToken: token, displayName: name }));
}

function setClaim(client: Client, roomId: string, claim: Parameters<typeof claimCall>[2]) {
  return sealedRoomView(claimCall(client, roomId, claim));
}

function readHostRoom(client: Client, roomId: string) {
  return sealedRoomView(readRoomCall(client, roomId, null));
}

describe.skipIf(!isIntegrationTestReady)("assignment room claims and closing", () => {
  let host: TestUser;
  let hostClient: Client;
  let anonClient: Client;

  beforeAll(async () => {
    [host] = await createTestUsers(1);
    hostClient = authenticateAs(host);
    anonClient = anonymousVisitor();
  });

  it("uses absolute ticks, item revisions, and self-only guest writes", async () => {
    const room = await roomArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const token = memberToken("B");
    const guest = await joinRoom(anonClient, room, token, "Bia");
    const item = guest.room.items[0];
    const hostId = created.room.selfParticipantId;
    const guestId = guest.room.selfParticipantId;

    const guestTakes = { memberToken: token, item, participantId: guestId, ticks: 60_000 };
    const claimed = await setClaim(anonClient, args.p_room_id, guestTakes);
    expect(claimed.room.status).toBe("open");
    expect(claimed.room.claims).toContainEqual({
      itemId: item.id,
      participantId: guestId,
      ticks: 60_000,
    });
    const changedRevision = claimed.room.items[0].revision;
    const changedRoomRevision = claimed.room.revision;

    const noOp = await setClaim(anonClient, args.p_room_id, guestTakes);
    expect(noOp.room.items[0].revision).toBe(changedRevision);
    expect(noOp.room.revision).toBe(changedRoomRevision);

    const changedItem = { id: item.id, revision: changedRevision };
    expect(
      await expectRpcError(
        claimCall(anonClient, args.p_room_id, {
          memberToken: token,
          item: changedItem,
          participantId: hostId,
          ticks: 1,
        }),
      ),
    ).toContain("not_a_member");

    const secondItem = noOp.room.items[1];
    const otherItemChange = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: secondItem,
      participantId: hostId,
      ticks: 1,
    });
    const corrected = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: changedItem,
      participantId: guestId,
      ticks: 120_000,
    });
    expect(corrected.room.revision).toBeGreaterThan(otherItemChange.room.revision);
    expect(corrected.room.claims).toContainEqual({
      itemId: item.id,
      participantId: guestId,
      ticks: 120_000,
    });
    expect(
      await expectRpcError(
        claimCall(hostClient, args.p_room_id, {
          memberToken: null,
          item: { id: item.id, revision: corrected.room.items[0].revision },
          participantId: hostId,
          ticks: 1,
        }),
      ),
    ).toContain("item_unavailable");
  });

  it("requires exact quantity claims and closes only explicitly", async () => {
    const { args } = await roomArgs(host);
    const created = await createRoom(hostClient, args);
    const hostId = created.room.selfParticipantId;
    const first = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: created.room.items[0],
      participantId: hostId,
      ticks: 120_000,
    });
    expect(first.room.status).toBe("open");
    expect(await expectRpcError(closeRoomCall(hostClient, args.p_room_id, first.room.revision))).toContain(
      "room_incomplete",
    );

    const complete = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: first.room.items[1],
      participantId: hostId,
      ticks: 120_000,
    });
    expect(complete.room.status).toBe("open");
    const closed = await sealedRoomView(closeRoomCall(hostClient, args.p_room_id, complete.room.revision));
    expect(closed.room.status).toBe("closed");

    const corrected = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: closed.room.items[0],
      participantId: hostId,
      ticks: 119_999,
    });
    expect(corrected.room.status).toBe("closed");
    const retried = await sealedRoomView(closeRoomCall(hostClient, args.p_room_id, 1));
    expect(retried.room.revision).toBe(corrected.room.revision);
  });

  it("rejects guest edits after close and all edits after cancellation", async () => {
    const room = await roomArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const token = memberToken("C");
    const guest = await joinRoom(anonClient, room, token, "Caio");
    let view = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: created.room.items[0],
      participantId: created.room.selfParticipantId,
      ticks: 120_000,
    });
    view = await setClaim(hostClient, args.p_room_id, {
      memberToken: null,
      item: view.room.items[1],
      participantId: created.room.selfParticipantId,
      ticks: 120_000,
    });
    const closed = await sealedRoomView(closeRoomCall(hostClient, args.p_room_id, view.room.revision));
    expect(
      await expectRpcError(
        claimCall(anonClient, args.p_room_id, {
          memberToken: token,
          item: closed.room.items[0],
          participantId: guest.room.selfParticipantId,
          ticks: 1,
        }),
      ),
    ).toContain("room_closed");

    const { args: cancelledArgs } = await roomArgs(host);
    const cancelledRoom = await createRoom(hostClient, cancelledArgs);
    await sealedRoomView(cancelRoomCall(hostClient, cancelledArgs.p_room_id, cancelledRoom.room.revision));
    expect(
      await expectRpcError(
        claimCall(hostClient, cancelledArgs.p_room_id, {
          memberToken: null,
          item: { id: cancelledRoom.room.items[0].id, revision: 1 },
          participantId: cancelledRoom.room.selfParticipantId,
          ticks: 1,
        }),
      ),
    ).toContain("room_cancelled");
  });

  it("serializes contested claims on one item", async () => {
    const room = await roomArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const firstToken = memberToken("D");
    const secondToken = memberToken("E");
    const first = await joinRoom(anonClient, room, firstToken, "Dani");
    const second = await joinRoom(anonClient, room, secondToken, "Eli");
    const item = created.room.items[0];
    const race = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      { roomId: args.p_room_id, queryContains: ["set_assignment_room_claim", "set_assignment_room_claim"] },
      async () =>
        Promise.all([
          claimCall(anonClient, args.p_room_id, {
            memberToken: firstToken,
            item,
            participantId: first.room.selfParticipantId,
            ticks: 120_000,
          }),
          claimCall(anonClient, args.p_room_id, {
            memberToken: secondToken,
            item,
            participantId: second.room.selfParticipantId,
            ticks: 120_000,
          }),
        ]),
    );
    expect(race.contention.observed).toBe(true);
    expect(race.result.filter((result) => result.error === null)).toHaveLength(1);
    const view = await readHostRoom(hostClient, args.p_room_id);
    expect(
      view.room.claims.filter((claim) => claim.itemId === item.id).reduce((sum, claim) => sum + claim.ticks, 0),
    ).toBe(120_000);
  });

  it("serializes release against claim and claim against closing", async () => {
    const room = await roomArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const firstToken = memberToken("F");
    const secondToken = memberToken("G");
    const first = await joinRoom(anonClient, room, firstToken, "Fê");
    const second = await joinRoom(anonClient, room, secondToken, "Gabi");
    const claimed = await setClaim(anonClient, args.p_room_id, {
      memberToken: firstToken,
      item: created.room.items[0],
      participantId: first.room.selfParticipantId,
      ticks: 120_000,
    });
    const contested = { id: created.room.items[0].id, revision: claimed.room.items[0].revision };
    const releaseRace = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      { roomId: args.p_room_id, queryContains: ["set_assignment_room_claim", "set_assignment_room_claim"] },
      async () =>
        Promise.all([
          claimCall(anonClient, args.p_room_id, {
            memberToken: firstToken,
            item: contested,
            participantId: first.room.selfParticipantId,
            ticks: 0,
          }),
          claimCall(anonClient, args.p_room_id, {
            memberToken: secondToken,
            item: contested,
            participantId: second.room.selfParticipantId,
            ticks: 120_000,
          }),
        ]),
    );
    expect(releaseRace.contention.observed).toBe(true);
    expect(releaseRace.result.filter((result) => result.error === null)).toHaveLength(1);

    const current = await readHostRoom(hostClient, args.p_room_id);
    const item = current.room.items[1];
    const closeRace = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      { roomId: args.p_room_id, queryContains: ["set_assignment_room_claim", "close_assignment_room"] },
      async () =>
        Promise.all([
          claimCall(hostClient, args.p_room_id, {
            memberToken: null,
            item,
            participantId: created.room.selfParticipantId,
            ticks: 120_000,
          }),
          closeRoomCall(hostClient, args.p_room_id, current.room.revision),
        ]),
    );
    expect(closeRace.contention.observed).toBe(true);
    expect(closeRace.result[0].error).toBeNull();
    expect(closeRace.result[1].error?.message).toMatch(/room_incomplete|stale_version/);
    const final = await readHostRoom(hostClient, args.p_room_id);
    expect(final.room.status).toBe("open");
  });

  it("keeps claim removal races coherent and rejects cross-room ids", async () => {
    const room = await roomArgs(host);
    const { args } = room;
    const created = await createRoom(hostClient, args);
    const token = memberToken("H");
    const guest = await joinRoom(anonClient, room, token, "Helô");
    const { args: otherArgs } = await roomArgs(host);
    const other = await createRoom(hostClient, otherArgs);
    expect(
      await expectRpcError(
        claimCall(hostClient, args.p_room_id, {
          memberToken: null,
          item: { id: other.room.items[0].id, revision: 1 },
          participantId: guest.room.selfParticipantId,
          ticks: 1,
        }),
      ),
    ).toContain("item_unavailable");

    const current = await readHostRoom(hostClient, args.p_room_id);
    const race = await raceOnRoomLock(
      process.env.SUPABASE_DB_URL!,
      { roomId: args.p_room_id, queryContains: ["set_assignment_room_claim", "remove_assignment_room_participant"] },
      async () =>
        Promise.all([
          claimCall(anonClient, args.p_room_id, {
            memberToken: token,
            item: created.room.items[0],
            participantId: guest.room.selfParticipantId,
            ticks: 120_000,
          }),
          removeParticipantCall(hostClient, args.p_room_id, {
            participantId: guest.room.selfParticipantId,
            revision: current.room.revision,
            joinToken: joinToken("I"),
          }),
        ]),
    );
    expect(race.contention.observed).toBe(true);
    expect(race.result.filter((result) => result.error === null)).toHaveLength(1);
    const view = await readHostRoom(hostClient, args.p_room_id);
    const removed = view.room.participants.find((participant) => participant.id === guest.room.selfParticipantId);
    if (removed?.removed) {
      expect(view.room.claims.some((claim) => claim.participantId === guest.room.selfParticipantId)).toBe(false);
    }

    await withPg(async (db) => {
      await db.query(
        "update public.assignment_rooms set status = 'finalized', closed_at = clock_timestamp() where id = $1",
        [otherArgs.p_room_id],
      );
    });
    expect(
      await expectRpcError(
        claimCall(hostClient, otherArgs.p_room_id, {
          memberToken: null,
          item: { id: other.room.items[0].id, revision: 1 },
          participantId: other.room.selfParticipantId,
          ticks: 1,
        }),
      ),
    ).toContain("room_closed");
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room claims and closing", () => {
  it("carries a guest's own claim into the signed bill and refuses every claim after finalize", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const anon = anonymousVisitor();
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: HEADER.title },
      header: HEADER,
      items: ITEMS.slice(0, 1),
    });
    const guest = await room.join(anon, "Bia");
    const guestClaim = (ticks: number) =>
      claimCall(anon, room.roomId, {
        memberToken: guest.memberToken,
        item: room.snapshot().items[0],
        participantId: guest.participantId,
        ticks,
      });
    const wire = await sealedRoomView(guestClaim(90_000));
    room.track(await openSealedRoomView(wire, await importAeadKey(room.roomKey)));
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 30_000 }]);
    const closed = await room.close();
    expect(await expectRpcError(guestClaim(1))).toBe("room_closed");

    const prepared = await host.prepareRoomFinalize(hostPays(room, closed, 4_000));
    expect(prepared.money.shares).toEqual([1_000, 3_000]);
    await prepared.send();
    expect(
      (
        await readActorRoomBill(anon, { roomId: room.roomId, roomKey: room.roomKey, memberToken: guest.memberToken })
      ).shareOf(guest.participantId),
    ).toBe(3_000);

    expect(await expectRpcError(guestClaim(120_000))).toBe("room_closed");
    await expect(room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }])).rejects.toMatchObject({
      code: "room_closed",
    });
  });
});
