import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { HostRoomView } from "@/rooms/domain/room-bill";
import { ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import {
  type RoomBillIndex,
  type CreateRoomInput,
  type AssignmentBillBreakdown,
  type AssignmentGroupTarget,
  type RoomLedgerCompletion,
  type RoomView,
} from "@/rooms/domain/room";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { keyedRoomArgs, sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { Database } from "@/shared/backend/database";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue } from "./e2ee-actor-rpc";

function randomRoomToken(): string {
  return `armj1_${toBase64Url(randomBytes(32))}`;
}

function randomMemberToken(): string {
  return `armm1_${toBase64Url(randomBytes(32))}`;
}

// Sealed person names must be non-empty.
const DEFAULT_ACTOR_NAME = "Participante";

async function sealActorSlot(roomId: string, key: CryptoKey, displayName: string) {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key,
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { participantId, personCt: toPgBytea(person) };
}

async function joinActorRoom(
  client: SupabaseClient<Database>,
  input: {
    roomId: string;
    joinToken: string;
    memberToken: string;
    key: CryptoKey;
    displayName: string;
  },
): Promise<RoomView> {
  const slot = await sealActorSlot(input.roomId, input.key, input.displayName);
  const wire = actorRpcValue(
    await client.rpc("join_assignment_room", {
      p_room_id: input.roomId,
      p_join_token: input.joinToken,
      p_member_token: input.memberToken,
      p_participant_id: slot.participantId,
      p_person_ct: slot.personCt,
    }),
    decodeSealedRoomView,
  );
  return openSealedRoomView(wire, input.key);
}

export function anonymousVisitor(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("an anonymous visitor needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function prepareActorKeyedRoom(actor: E2eeActor, input: CreateRoomInput) {
  const roomId = crypto.randomUUID();
  const joinToken = randomRoomToken();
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
      const wire = actorRpcValue(await actor.client.rpc("create_assignment_room", args), decodeSealedRoomView);
      return { view: await openSealedRoomView(wire, await importAeadKey(roomKey)), roomKey };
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
    anon: SupabaseClient<Database>;
  },
) {
  const room = await prepareActorKeyedRoom(host, {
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
    participants: [{ id: crypto.randomUUID(), displayName: input.hostName, userId: host.userId }],
  });
  const { view } = await room.send();
  const key = await importAeadKey(room.roomKey);
  const participantIds = [view.room.selfParticipantId];
  const memberTokens: string[] = [];
  const joiners = [
    ...input.accounts.map(({ client }) => ({ client, displayName: DEFAULT_ACTOR_NAME })),
    ...input.guests.map((displayName) => ({ client: input.anon, displayName })),
  ];
  for (const { client, displayName } of joiners) {
    const token = `armm1_${toBase64Url(randomBytes(32))}`;
    const joined = await joinActorRoom(client, {
      roomId: room.roomId,
      joinToken: room.joinToken,
      memberToken: token,
      key,
      displayName,
    });
    participantIds.push(joined.room.selfParticipantId);
    memberTokens.push(token);
  }
  const [item] = view.room.items;
  const claimedWire = actorRpcValue(
    await host.client.rpc("set_assignment_room_item_claims", {
      p_room_id: room.roomId,
      p_item_id: item.id,
      p_expected_item_revision: item.revision,
      p_claims: participantIds.map((participantId) => ({
        participantId,
        ticks: ROOM_TICKS_PER_UNIT / participantIds.length,
      })),
    }),
    decodeSealedRoomView,
  );
  const claimed = await openSealedRoomView(claimedWire, key);
  const closedWire = actorRpcValue(
    await host.client.rpc("close_assignment_room", {
      p_room_id: room.roomId,
      p_expected_revision: claimed.room.revision,
    }),
    decodeSealedRoomView,
  );
  const closed = await openSealedRoomView(closedWire, key);
  if (closed.role !== "host") throw new Error("expected the host view of the closed room");
  return { roomId: room.roomId, roomKey: room.roomKey, memberTokens, view: closed };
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
      const joined = track(await joinActorRoom(client, { roomId, joinToken, memberToken, key, displayName }));
      return { participantId: joined.room.selfParticipantId, memberToken };
    },
    async enter(client: SupabaseClient<Database>, displayName = DEFAULT_ACTOR_NAME): Promise<ActorRoomSlot> {
      const memberToken = randomMemberToken();
      const slot = await sealActorSlot(roomId, key, displayName);
      const wire = actorRpcValue(
        await client.rpc("enter_group_assignment_room", {
          p_room_id: roomId,
          p_member_token: memberToken,
          p_participant_id: slot.participantId,
          p_person_ct: slot.personCt,
        }),
        decodeSealedRoomView,
      );
      const entered = track(await openSealedRoomView(wire, key));
      return { participantId: entered.room.selfParticipantId, memberToken };
    },
    async claim(
      itemIndex: number,
      claims: ReadonlyArray<{ participantId: string; ticks: number }>,
    ): Promise<HostRoomView> {
      const item = snapshot.items[itemIndex];
      const wire = actorRpcValue(
        await host.client.rpc("set_assignment_room_item_claims", {
          p_room_id: roomId,
          p_item_id: item.id,
          p_expected_item_revision: item.revision,
          p_claims: claims.map(({ participantId, ticks }) => ({ participantId, ticks })),
        }),
        decodeSealedRoomView,
      );
      const claimed = track(await openSealedRoomView(wire, key));
      if (claimed.role !== "host") throw new Error("expected the host view of the claimed room");
      return claimed;
    },
    async close(): Promise<HostRoomView> {
      const wire = actorRpcValue(
        await host.client.rpc("close_assignment_room", {
          p_room_id: roomId,
          p_expected_revision: snapshot.revision,
        }),
        decodeSealedRoomView,
      );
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
