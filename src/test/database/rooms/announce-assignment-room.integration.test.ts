import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  queryRows,
  type TestUser,
} from "@/test/integration-helpers";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { decodeLedgerSince } from "@/ledger/infrastructure/ledger-wire";
import type { CreateRoomInput, AssignmentGroupTarget } from "@/rooms/domain/room";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hostPays, openActorRoom, prepareHostRoom, type ActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import { anonymousVisitor } from "@/test/integration-helpers";
import { cancelRoomCall, claimCall, closeRoomCall, sealedRoomView, type CreateRoomArgs } from "@/test/room-rpc";

type Client = SupabaseClient<Database>;

const HEADER = {
  title: "Conta do grupo",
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
];
const ROOM_TOTAL_CENTS = 4_500;

function existingTarget(groupId: string): AssignmentGroupTarget {
  return { kind: "existing", groupId };
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateRoomArgs> {
  return (await prepareHostRoom(host, { groupTarget, header: HEADER, items: ITEMS })).args;
}

function createRoom(client: Client, args: CreateRoomArgs): Promise<SealedRoomView> {
  return sealedRoomView(client.rpc("create_assignment_room", args));
}

async function claimEveryItemAsHost(hostClient: Client, created: SealedRoomView): Promise<SealedRoomView> {
  const participantId = created.room.selfParticipantId;
  let view = created;
  for (const item of created.room.items) {
    view = await sealedRoomView(
      claimCall(hostClient, created.room.id, { memberToken: null, item, participantId, ticks: 120_000 }),
    );
  }
  return view;
}

async function readRoomEvents(roomId: string): Promise<Array<{ kind: string; payload: Record<string, unknown> }>> {
  return queryRows("select kind, payload from public.group_events where payload->>'roomId' = $1", [roomId]);
}

type RoomEventRow = {
  kind: string;
  actor_id: string | null;
  subject_user_id: string | null;
  ledger_expense_id: string | null;
  ledger_settlement_id: string | null;
  ledger_seq: string | null;
};

async function readRoomEventRows(roomId: string): Promise<RoomEventRow[]> {
  return queryRows(
    "select kind, actor_id, subject_user_id, ledger_expense_id, ledger_settlement_id, ledger_seq from public.group_events where payload->>'roomId' = $1",
    [roomId],
  );
}

describe.skipIf(!isIntegrationTestReady)("announce assignment room", () => {
  let host: TestUser;
  let hostClient: Client;
  let groupId: string;

  beforeAll(async () => {
    [host] = await createTestUsers(1);
    hostClient = authenticateAs(host);
    groupId = await createKeyedGroup({ owner: host, accepted: [], name: "Grupo announce" });
  });

  it("announces once with the documented payload and replays the same event id", async () => {
    const created = await createRoom(hostClient, await roomArgs(host, existingTarget(groupId)));

    const ack = await rpcOk<{ eventId: number }>(hostClient, "announce_assignment_room", {
      p_room_id: created.room.id,
    });
    expect(Number.isInteger(ack.eventId)).toBe(true);

    const rows = await readRoomEvents(created.room.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("assignment_room_opened");
    expect(rows[0].payload).toEqual({
      roomId: created.room.id,
    });
    expect(await readRoomEventRows(created.room.id)).toEqual([
      {
        kind: "assignment_room_opened",
        actor_id: host.id,
        subject_user_id: null,
        ledger_expense_id: null,
        ledger_settlement_id: null,
        ledger_seq: null,
      },
    ]);

    const replay = await rpcOk<{ eventId: number }>(hostClient, "announce_assignment_room", {
      p_room_id: created.room.id,
    });
    expect(replay.eventId).toBe(ack.eventId);
    expect(await readRoomEvents(created.room.id)).toHaveLength(1);
  });

  it("refuses to announce closed and cancelled rooms", async () => {
    const closed = await createRoom(hostClient, await roomArgs(host, existingTarget(groupId)));
    const claimed = await claimEveryItemAsHost(hostClient, closed);
    await sealedRoomView(closeRoomCall(hostClient, closed.room.id, claimed.room.revision));
    await expect(
      expectRpcError(hostClient.rpc("announce_assignment_room", { p_room_id: closed.room.id })),
    ).resolves.toContain("room_closed");

    const cancelled = await createRoom(hostClient, await roomArgs(host, existingTarget(groupId)));
    await sealedRoomView(cancelRoomCall(hostClient, cancelled.room.id, cancelled.room.revision));
    await expect(
      expectRpcError(hostClient.rpc("announce_assignment_room", { p_room_id: cancelled.room.id })),
    ).resolves.toContain("room_cancelled");
  });
});

async function keyedAnnounceGroup() {
  const [ana, bruno, diego] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member, outsider] = await Promise.all([ana, bruno, diego].map(createE2eeActor));
  const open = (groupTarget: AssignmentGroupTarget) =>
    openActorRoom(host, { hostName: ana.name, groupTarget, header: HEADER, items: ITEMS });
  async function finalize(room: ActorRoom) {
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize(hostPays(room, await room.close(), ROOM_TOTAL_CENTS))).send();
  }
  return { host, member, outsider, groupId, existing: { kind: "existing", groupId } as const, open, finalize };
}

async function announceAs(actor: E2eeActor, roomId: string) {
  return actorRpcValue(
    await actor.client.rpc("announce_assignment_room", { p_room_id: roomId }),
    decodeAnnounceRoomResult,
  );
}

async function ledgerVersionOf(actor: E2eeActor, groupId: string) {
  return actorRpcValue(
    await actor.client.rpc("get_ledger_since", {
      p_group_id: groupId,
      p_after_seq: 0,
      p_limit: 500,
      p_fact_version: 3,
    }),
    decodeLedgerSince,
  ).ledgerVersion;
}

describe.skipIf(!isIntegrationTestReady)("encrypted announce assignment room", () => {
  it("announces a keyed room once without a ledger fact and replays the event after finalize", async () => {
    const { host, member, groupId, existing, open, finalize } = await keyedAnnounceGroup();
    const room = await open(existing);
    const before = await ledgerVersionOf(member, groupId);
    const { eventId } = await announceAs(host, room.roomId);
    expect(await readRoomEvents(room.roomId)).toEqual([
      {
        kind: "assignment_room_opened",
        payload: { roomId: room.roomId },
      },
    ]);
    expect(await ledgerVersionOf(member, groupId)).toBe(before);

    await finalize(room);
    expect(await announceAs(host, room.roomId)).toEqual({ eventId });
    expect(await readRoomEvents(room.roomId)).toHaveLength(1);
  });

  it("keeps announcing with the host of an open existing-group keyed room", async () => {
    const { host, member, outsider, existing, open, finalize } = await keyedAnnounceGroup();
    const room = await open(existing);
    for (const caller of [member, outsider]) {
      expect(await expectRpcError(caller.client.rpc("announce_assignment_room", { p_room_id: room.roomId }))).toBe(
        "room_host_required",
      );
    }
    expect(
      await expectRpcError(anonymousVisitor().rpc("announce_assignment_room", { p_room_id: room.roomId })),
    ).toMatch(/permission denied/);
    const newTarget = await open({ kind: "new", name: "Sala nova" });
    expect(await expectRpcError(host.client.rpc("announce_assignment_room", { p_room_id: newTarget.roomId }))).toBe(
      "invalid_operation",
    );
    await finalize(room);
    expect(await expectRpcError(host.client.rpc("announce_assignment_room", { p_room_id: room.roomId }))).toBe(
      "room_closed",
    );
    expect(await readRoomEvents(room.roomId)).toEqual([]);
  });
});
