import type { SupabaseClient } from "@supabase/supabase-js";
import type { HostRoomView } from "@/rooms/domain/room-bill";
import { ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import {
  type RoomBillIndex,
  type CreateRoomInput,
  type AssignmentBillBreakdown,
  type AssignmentGroupTarget,
  type RoomLedgerCompletion,
  type RoomView,
} from "@/rooms/domain/room";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { keyedRoomArgs, sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { Database } from "@/shared/backend/database";
import type { E2eeActor, PreparedRoomFinalize, RoomVersionInput } from "./e2ee-actor";
import { actorRpcValue } from "./e2ee-actor-rpc";
import { anonymousVisitor, createE2eeActor, type TestUser } from "./integration-helpers";
import {
  closeRoomCall,
  enterRoomCall,
  itemClaimsCall,
  joinRoomCall,
  randomJoinToken,
  randomMemberToken,
  sealedRoomView,
} from "./room-rpc";

// Sealed person names must be non-empty.
const DEFAULT_ACTOR_NAME = "Participante";

export async function prepareActorKeyedRoom(actor: E2eeActor, input: CreateRoomInput) {
  const roomId = crypto.randomUUID();
  const joinToken = randomJoinToken();
  const { roomKey, ownerKeyCt, groupRoomKey } = await actor.sealRoomKey({
    roomId,
    groupId: input.groupTarget.kind === "existing" ? input.groupTarget.groupId : undefined,
  });
  const draft = await sealCreateRoomDraft(input, roomId, roomKey);
  const args = keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupRoomKey, draft });
  return {
    args,
    roomId,
    joinToken,
    roomKey,
    groupRoomKey,
    async send(): Promise<{ view: RoomView; roomKey: Uint8Array }> {
      const wire = await sealedRoomView(actor.client.rpc("create_assignment_room", args));
      return { view: await openSealedRoomView(wire, await importAeadKey(roomKey)), roomKey };
    },
  };
}

/** The arguments of a room `host` is about to create, with the host first among the participants. */
export async function prepareHostRoom(
  host: TestUser,
  { named = [], ...input }: Omit<CreateRoomInput, "participants"> & { named?: CreateRoomInput["participants"] },
) {
  return prepareActorKeyedRoom(await createE2eeActor(host), {
    ...input,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }, ...named],
  });
}

/** `prepareRoomFinalize` input for a bill the host paid alone. */
export function hostPays(room: { roomKey: Uint8Array }, view: HostRoomView, amountCents: number) {
  return { view, roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents }] };
}

type RoomBillWrite = {
  room: { roomId: string; roomKey: Uint8Array };
  prepared: PreparedRoomFinalize;
  groupId: string;
  expectedVersionNo?: number;
};

/** The version that deletes a finalized bill: the sealed bill keeps its header and loses every line. */
export function roomDeletion({ room, prepared, groupId, expectedVersionNo }: RoomBillWrite): RoomVersionInput {
  return {
    roomId: room.roomId,
    roomKey: room.roomKey,
    participantIndexes: [],
    bill: {
      ...prepared.bill,
      items: [],
      itemAssignments: null,
      participants: [],
      shares: [],
      payers: [],
      totalCents: 0,
    },
    write: {
      kind: "lifecycle",
      lifecycle: "deleted",
      input: { groupId, expenseId: room.roomId, ...(expectedVersionNo === undefined ? {} : { expectedVersionNo }) },
    },
  };
}

/** The version that only renames a finalized bill. */
export function roomRetitle(
  title: string,
  { room, prepared, groupId, expectedVersionNo }: RoomBillWrite & { expectedVersionNo: number },
): RoomVersionInput {
  return {
    roomId: room.roomId,
    roomKey: room.roomKey,
    participantIndexes: prepared.participantIndexes,
    bill: { ...prepared.bill, title },
    write: {
      kind: "edit",
      input: {
        groupId,
        expenseId: room.roomId,
        expectedVersionNo,
        header: { ...prepared.header, title },
        payload: prepared.payload,
      },
    },
  };
}

/**
 * A keyed room the host closed for review: one shared item split evenly
 * between the host, the account joiners and the anonymous guests, in that
 * order. Member tokens follow the joiner order.
 */
export async function closedActorRoom(
  host: E2eeActor,
  input: {
    hostName: string;
    groupTarget: AssignmentGroupTarget;
    accounts: readonly E2eeActor[];
    guests: readonly string[];
  },
) {
  const room = await openActorRoom(host, {
    hostName: input.hostName,
    groupTarget: input.groupTarget,
    header: {
      title: "Rodízio",
      occurredOn: "2026-11-27",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    items: [
      {
        description: "Pizza",
        quantityMilliunits: 1_000,
        unitPriceCents: 6_000,
        totalPriceCents: 6_000,
        splitMode: "per_unit",
      },
    ],
  });
  const [pizza] = room.opened.room.items;
  const joined: ActorRoomSlot[] = [];
  for (const { client } of input.accounts) joined.push(await room.join(client));
  for (const displayName of input.guests) joined.push(await room.join(anonymousVisitor(), displayName));
  const participantIds = [room.hostParticipantId, ...joined.map(({ participantId }) => participantId)];
  const { roomId, roomKey } = room;
  const claimed = await sealedRoomView(
    itemClaimsCall(
      host.client,
      roomId,
      pizza,
      participantIds.map((participantId) => ({ participantId, ticks: ROOM_TICKS_PER_UNIT / participantIds.length })),
    ),
  );
  room.track(await openSealedRoomView(claimed, await importAeadKey(roomKey)));
  return { roomId, roomKey, memberTokens: joined.map(({ memberToken }) => memberToken), view: await room.close() };
}

export type ActorRoomSlot = { participantId: string; memberToken: string };

export interface ActorRoom {
  roomId: string;
  joinToken: string;
  roomKey: Uint8Array;
  opened: HostRoomView;
  hostParticipantId: string;
  snapshot(): RoomView["room"];
  track(next: RoomView): RoomView;
  join(client: SupabaseClient<Database>, displayName?: string): Promise<ActorRoomSlot>;
  enter(client: SupabaseClient<Database>, displayName?: string): Promise<ActorRoomSlot>;
  claim(itemIndex: number, claims: ReadonlyArray<{ participantId: string; ticks: number }>): Promise<HostRoomView>;
  close(): Promise<HostRoomView>;
}

/**
 * A keyed room the host drives one step at a time. Each step keeps the
 * snapshot it returned, so the next host write sends current revisions.
 */
export async function openActorRoom(
  host: E2eeActor,
  input: Omit<CreateRoomInput, "participants"> & {
    hostName: string;
    named?: CreateRoomInput["participants"];
  },
): Promise<ActorRoom> {
  const prepared = await prepareActorKeyedRoom(host, {
    groupTarget: input.groupTarget,
    header: input.header,
    items: input.items,
    participants: [
      { id: crypto.randomUUID(), displayName: input.hostName, userId: host.userId },
      ...(input.named ?? []),
    ],
  });
  const { view } = await prepared.send();
  if (view.role !== "host") throw new Error("expected the host view of the new room");
  const { roomId, joinToken, roomKey } = prepared;
  const key = await importAeadKey(roomKey);
  let snapshot = view.room;
  function track(next: RoomView): RoomView {
    snapshot = next.room;
    return next;
  }
  return {
    roomId,
    joinToken,
    roomKey,
    opened: view,
    hostParticipantId: view.room.selfParticipantId,
    snapshot: () => snapshot,
    track,
    async join(client: SupabaseClient<Database>, displayName = DEFAULT_ACTOR_NAME): Promise<ActorRoomSlot> {
      const memberToken = randomMemberToken();
      const wire = await sealedRoomView(joinRoomCall(client, prepared, { memberToken, displayName }));
      const joined = track(await openSealedRoomView(wire, key));
      return { participantId: joined.room.selfParticipantId, memberToken };
    },
    async enter(client: SupabaseClient<Database>, displayName = DEFAULT_ACTOR_NAME): Promise<ActorRoomSlot> {
      const memberToken = randomMemberToken();
      const wire = await sealedRoomView(enterRoomCall(client, prepared, { memberToken, displayName }));
      const entered = track(await openSealedRoomView(wire, key));
      return { participantId: entered.room.selfParticipantId, memberToken };
    },
    async claim(
      itemIndex: number,
      claims: ReadonlyArray<{ participantId: string; ticks: number }>,
    ): Promise<HostRoomView> {
      const wire = await sealedRoomView(itemClaimsCall(host.client, roomId, snapshot.items[itemIndex], claims));
      const claimed = track(await openSealedRoomView(wire, key));
      if (claimed.role !== "host") throw new Error("expected the host view of the claimed room");
      return claimed;
    },
    async close(): Promise<HostRoomView> {
      const wire = await sealedRoomView(closeRoomCall(host.client, roomId, snapshot.revision));
      const closed = track(await openSealedRoomView(wire, key));
      if (closed.role !== "host") throw new Error("expected the host view of the closed room");
      return closed;
    },
  };
}

export type ActorRoomBill = {
  completion: RoomLedgerCompletion;
  bill: AssignmentBillBreakdown;
  participantIndexes: RoomBillIndex[];
  shareOf(roomParticipantId: string): number | undefined;
};

export async function readActorRoomBill(
  client: SupabaseClient<Database>,
  input: {
    roomId: string;
    roomKey: Uint8Array;
    memberToken?: string;
  },
): Promise<ActorRoomBill> {
  const completion = actorRpcValue(
    await client.rpc("get_assignment_room_ledger_completion", {
      p_room_id: input.roomId,
      p_completion_version: 2,
      ...(input.memberToken === undefined ? {} : { p_member_token: input.memberToken }),
    }),
    decodeRoomLedgerCompletion,
  );
  const { bill, participantIndexes } = await openRoomBill({
    roomId: input.roomId,
    key: await importAeadKey(input.roomKey),
    versionNo: completion.versionNo,
    lifecycle: completion.lifecycle,
    ct: fromPgBytea(completion.billCt),
  });
  return {
    completion,
    bill,
    participantIndexes,
    shareOf(roomParticipantId) {
      const slot = participantIndexes.find((entry) => entry.roomParticipantId === roomParticipantId);
      return slot === undefined ? undefined : bill.shares[slot.index];
    },
  };
}
