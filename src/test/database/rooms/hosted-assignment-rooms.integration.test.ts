import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { type AssignmentGroupTarget, type CreateRoomInput, type SealedRoomSummary } from "@/rooms/domain/room";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeHostedRooms } from "@/rooms/infrastructure/room-wire";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";

type Client = SupabaseClient<Database>;
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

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

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateArgs> {
  const prepared = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget,
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  return prepared.args;
}

function rpcRoom(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>,
): Promise<SealedRoomView> {
  return rpcDecoded(client, name, args as never, decodeSealedRoomView);
}

function listHosted(client: Client): Promise<SealedRoomSummary[]> {
  return rpcDecoded(client, "list_hosted_assignment_rooms", {} as never, decodeHostedRooms);
}

async function claimEveryItem(client: Client, created: SealedRoomView): Promise<SealedRoomView> {
  let view = created;
  for (const item of created.room.items) {
    view = await rpcRoom(client, "set_assignment_room_claim", {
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

async function closeRoom(client: Client, view: SealedRoomView): Promise<SealedRoomView> {
  return rpcRoom(client, "close_assignment_room", {
    p_room_id: view.room.id,
    p_expected_revision: view.room.revision,
  });
}

async function slotArgs(actor: E2eeActor, roomId: string, displayName: string) {
  const participantId = crypto.randomUUID();
  const key = await importAeadKey(await actor.openRoomKey(roomId));
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key,
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { participantId, personCt: toPgBytea(person) };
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
    anonClient = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    groupId = await createKeyedGroup({ owner: host, accepted: [member], name: "Viagem Floripa" });
  });

  it("lists open rooms with and without a group, newest first, with live progress", async () => {
    const grouped = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "existing", groupId }),
    );
    const standalone = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "new", name: "Bar do Zé" }),
    );
    const pizza = standalone.room.items[0];
    await rpcRoom(hostClient, "set_assignment_room_claim", {
      p_room_id: standalone.room.id,
      p_member_token: null,
      p_item_id: pizza.id,
      p_participant_id: standalone.room.selfParticipantId,
      p_expected_item_revision: pizza.revision,
      p_ticks: 120_000,
    });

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
    const closing = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "new", name: "Revisão" }),
    );
    const closed = await closeRoom(hostClient, await claimEveryItem(hostClient, closing));

    const cancelling = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "new", name: "Cancelada" }),
    );
    await rpcRoom(hostClient, "cancel_assignment_room", {
      p_room_id: cancelling.room.id,
      p_expected_revision: cancelling.room.revision,
    });

    const finalizing = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "existing", groupId }),
    );
    const toFinalize = await closeRoom(hostClient, await claimEveryItem(hostClient, finalizing));
    const actor = await createE2eeActor(host);
    const roomKey = await actor.openRoomKey(toFinalize.room.id);
    const view = await openSealedRoomView(toFinalize, await importAeadKey(roomKey));
    if (view.role !== "host") throw new Error("expected a host view after closing");
    const prepared = await actor.prepareRoomFinalize({
      view,
      roomKey,
      payers: [{ participantIndex: 0, amountCents: view.room.totalCents }],
    });
    await prepared.send();

    const rooms = await listHosted(hostClient);
    expect(rooms.find((room) => room.id === closed.room.id)?.status).toBe("closed");
    const ids = rooms.map((room) => room.id);
    expect(ids).not.toContain(cancelling.room.id);
    expect(ids).not.toContain(finalizing.room.id);
  });

  it("never lists a room to people who only joined it", async () => {
    const grouped = await rpcRoom(
      hostClient,
      "create_assignment_room",
      await roomArgs(host, { kind: "existing", groupId }),
    );
    const hostActor = await createE2eeActor(host);
    const memberSlot = await slotArgs(hostActor, grouped.room.id, member.name);
    await rpcRoom(memberClient, "enter_group_assignment_room", {
      p_room_id: grouped.room.id,
      p_member_token: memberToken(),
      p_participant_id: memberSlot.participantId,
      p_person_ct: memberSlot.personCt,
    });
    const standaloneArgs = await roomArgs(host, { kind: "new", name: "Bar" });
    const standalone = await rpcRoom(hostClient, "create_assignment_room", standaloneArgs);
    const joinerSlot = await slotArgs(hostActor, standalone.room.id, joiner.name);
    await rpcRoom(joinerClient, "join_assignment_room", {
      p_room_id: standalone.room.id,
      p_join_token: standaloneArgs.p_join_token,
      p_member_token: memberToken(),
      p_participant_id: joinerSlot.participantId,
      p_person_ct: joinerSlot.personCt,
    });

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
    const created = await rpcRoom(
      leaverClient,
      "create_assignment_room",
      await roomArgs(leaver, { kind: "existing", groupId: ownGroupId }),
    );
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
    await (
      await host.prepareRoomFinalize({
        view: await finalizing.close(),
        roomKey: finalizing.roomKey,
        payers: [{ participantIndex: 0, amountCents: ROOM_TOTAL_CENTS }],
      })
    ).send();

    const rooms = await listHosted(host.client);
    expect(rooms.find((room) => room.id === reviewing.roomId)).toMatchObject({ status: "closed", groupId });
    expect(rooms.map(({ id }) => id)).not.toContain(finalizing.roomId);
  });
});
