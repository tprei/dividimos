import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { type AssignmentGroupTarget, type CreateRoomInput, type SealedRoomSummary } from "@/rooms/domain/room";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { decodeHostedRooms } from "@/rooms/infrastructure/room-wire";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hostPays, openActorRoom, prepareHostRoom } from "@/test/e2ee-actor-room";
import {
  cancelRoomCall,
  claimCall,
  closeRoomCall,
  enterRoomCall,
  joinRoomCall,
  randomMemberToken,
  sealedRoomView,
  type CreateRoomArgs,
} from "@/test/room-rpc";

type Client = SupabaseClient<Database>;

const HEADER = {
  title: "Bar do Zé",
  occurredOn: "2026-09-27",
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
    description: "Suco",
    quantityMilliunits: 1_000,
    unitPriceCents: 1_000,
    totalPriceCents: 1_000,
    splitMode: "per_unit",
  },
];
const ROOM_TOTAL_CENTS = 5_600;

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateRoomArgs> {
  return (await prepareHostRoom(host, { groupTarget, header: HEADER, items: ITEMS })).args;
}

function createRoom(client: Client, args: CreateRoomArgs): Promise<SealedRoomView> {
  return sealedRoomView(client.rpc("create_assignment_room", args));
}

function listHosted(client: Client): Promise<SealedRoomSummary[]> {
  return rpcDecoded(client, "list_hosted_assignment_rooms", {} as never, decodeHostedRooms);
}

async function claimEveryItem(client: Client, created: SealedRoomView): Promise<SealedRoomView> {
  let view = created;
  for (const item of created.room.items) {
    const claim = { memberToken: null, item, participantId: created.room.selfParticipantId, ticks: 120_000 };
    view = await sealedRoomView(claimCall(client, created.room.id, claim));
  }
  return view;
}

describe.skipIf(!isIntegrationTestReady)("rooms a host can get back to", () => {
  let host: TestUser;
  let member: TestUser;
  let joiner: TestUser;
  let hostClient: Client;
  let memberClient: Client;
  let joinerClient: Client;
  let anonClient: Client;
  let groupId: string;

  beforeAll(async () => {
    [host, member, joiner] = await createTestUsers(3);
    hostClient = authenticateAs(host);
    memberClient = authenticateAs(member);
    joinerClient = authenticateAs(joiner);
    anonClient = anonymousVisitor();
    groupId = await createKeyedGroup({ owner: host, accepted: [member], name: "Viagem Floripa" });
  });

  it("lists open rooms with and without a group, newest first, with live progress", async () => {
    const grouped = await createRoom(hostClient, await roomArgs(host, { kind: "existing", groupId }));
    const standalone = await createRoom(hostClient, await roomArgs(host, { kind: "new", name: "Bar do Zé" }));
    const pizza = standalone.room.items[0];
    const claim = { memberToken: null, item: pizza, participantId: standalone.room.selfParticipantId, ticks: 120_000 };
    await sealedRoomView(claimCall(hostClient, standalone.room.id, claim));

    const rooms = await listHosted(hostClient);
    const ids = rooms.map((room) => room.id);
    expect(ids.indexOf(standalone.room.id)).toBeLessThan(ids.indexOf(grouped.room.id));

    const listedStandalone = rooms.find((room) => room.id === standalone.room.id);
    if (!listedStandalone) throw new Error("the standalone room is not listed");
    const hostActor = await createE2eeActor(host);
    const opened = await openSealedRoomSummary(
      listedStandalone,
      await importAeadKey(await hostActor.openRoomKey(standalone.room.id)),
    );
    expect(opened).toMatchObject({
      groupId: null,
      status: "open",
      title: "Bar do Zé",
      totalCents: ROOM_TOTAL_CENTS,
      itemCount: 2,
      ownedItemCount: 1,
      host: { id: host.id },
      claimers: [{ userId: host.id }],
      expenseId: null,
    });
    expect(rooms.find((room) => room.id === grouped.room.id)).toMatchObject({
      groupId,
      status: "open",
      ownedItemCount: 0,
      claimers: [],
    });
  });

  it("keeps rooms in review and drops finalized and cancelled ones", async () => {
    const closing = await createRoom(hostClient, await roomArgs(host, { kind: "new", name: "Revisão" }));
    const claimed = await claimEveryItem(hostClient, closing);
    const closed = await sealedRoomView(closeRoomCall(hostClient, claimed.room.id, claimed.room.revision));

    const cancelling = await createRoom(hostClient, await roomArgs(host, { kind: "new", name: "Cancelada" }));
    await sealedRoomView(cancelRoomCall(hostClient, cancelling.room.id, cancelling.room.revision));

    const finalizing = await createRoom(hostClient, await roomArgs(host, { kind: "existing", groupId }));
    const covered = await claimEveryItem(hostClient, finalizing);
    const toFinalize = await sealedRoomView(closeRoomCall(hostClient, covered.room.id, covered.room.revision));
    const actor = await createE2eeActor(host);
    const roomKey = await actor.openRoomKey(toFinalize.room.id);
    const view = await openSealedRoomView(toFinalize, await importAeadKey(roomKey));
    if (view.role !== "host") throw new Error("expected a host view after closing");
    const prepared = await actor.prepareRoomFinalize(hostPays({ roomKey }, view, view.room.totalCents));
    await prepared.send();

    const rooms = await listHosted(hostClient);
    expect(rooms.find((room) => room.id === closed.room.id)?.status).toBe("closed");
    const ids = rooms.map((room) => room.id);
    expect(ids).not.toContain(cancelling.room.id);
    expect(ids).not.toContain(finalizing.room.id);
  });

  it("never lists a room to people who only joined it", async () => {
    const grouped = await createRoom(hostClient, await roomArgs(host, { kind: "existing", groupId }));
    const hostActor = await createE2eeActor(host);
    await sealedRoomView(
      enterRoomCall(
        memberClient,
        { roomId: grouped.room.id, roomKey: await hostActor.openRoomKey(grouped.room.id) },
        { memberToken: randomMemberToken(), displayName: member.name },
      ),
    );
    const standaloneArgs = await roomArgs(host, { kind: "new", name: "Bar" });
    const standalone = await createRoom(hostClient, standaloneArgs);
    const standaloneRoom = {
      roomId: standalone.room.id,
      joinToken: standaloneArgs.p_join_token,
      roomKey: await hostActor.openRoomKey(standalone.room.id),
    };
    await sealedRoomView(
      joinRoomCall(joinerClient, standaloneRoom, { memberToken: randomMemberToken(), displayName: joiner.name }),
    );

    await expect(listHosted(memberClient)).resolves.toEqual([]);
    await expect(listHosted(joinerClient)).resolves.toEqual([]);
  });

  it("keeps a hosted room listed under its group after the host leaves it", async () => {
    const [leaver] = await createTestUsers(1);
    const leaverClient = authenticateAs(leaver);
    const { groupId: ownGroupId } = await rpcDecoded(
      authenticateAs(host),
      "create_group",
      await createGroupArgs(host, "Churrasco", [leaver.id]),
      decodeMutationAck,
    );
    await acceptInvitation(leaver, ownGroupId);
    const created = await createRoom(leaverClient, await roomArgs(leaver, { kind: "existing", groupId: ownGroupId }));
    expect((await listHosted(leaverClient))[0]).toMatchObject({ id: created.room.id, groupId: ownGroupId });

    const left = await leaverClient.rpc("leave_group", { p_group_id: ownGroupId });
    expect(left.error).toBeNull();

    expect((await listHosted(leaverClient))[0]).toMatchObject({
      id: created.room.id,
      groupId: ownGroupId,
    });
  });

  it("denies anonymous callers", async () => {
    await expect(expectRpcError(anonClient.rpc("list_hosted_assignment_rooms"))).resolves.toMatch(/permission denied/);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted rooms a host can get back to", () => {
  it("keeps keyed rooms in review and drops ledger-finalized ones", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const host = await createE2eeActor(ana);
    const target = { kind: "existing" as const, groupId };
    const reviewing = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: target,
      header: HEADER,
      items: ITEMS,
    });
    const finalizing = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: target,
      header: HEADER,
      items: ITEMS,
    });
    for (const room of [reviewing, finalizing]) {
      for (const itemIndex of [0, 1])
        await room.claim(itemIndex, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    }
    await reviewing.close();
    await (await host.prepareRoomFinalize(hostPays(finalizing, await finalizing.close(), ROOM_TOTAL_CENTS))).send();

    const rooms = await listHosted(host.client);
    expect(rooms.find((room) => room.id === reviewing.roomId)).toMatchObject({ status: "closed", groupId });
    expect(rooms.map(({ id }) => id)).not.toContain(finalizing.roomId);
  });
});
