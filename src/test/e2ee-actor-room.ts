import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { HostRoomView } from "@/lib/assignment-room-bill";
import { ROOM_TICKS_PER_UNIT } from "@/lib/assignment-room-money";
import { toBase64Url } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";
import { decodeAssignmentRoomView } from "@/lib/ledger/decode-assignment-room";
import type { CreateAssignmentRoomInput } from "@/lib/sync/assignment-rooms";
import { keyedRoomArgs } from "@/lib/sync/room-write-args";
import type { AssignmentGroupTarget, AssignmentRoomView } from "@/types/assignment-room";
import type { Database } from "@/types/database";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue } from "./e2ee-actor-rpc";

function randomRoomToken(): string {
  return `armj1_${toBase64Url(randomBytes(32))}`;
}

function randomMemberToken(): string {
  return `armm1_${toBase64Url(randomBytes(32))}`;
}

export function anonymousVisitor(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("an anonymous visitor needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function prepareActorKeyedRoom(actor: E2eeActor, input: CreateAssignmentRoomInput) {
  const roomId = crypto.randomUUID();
  const joinToken = randomRoomToken();
  const { roomKey, ownerKeyCt, groupKey } = await actor.sealRoomKey({
    roomId,
    groupId: input.groupTarget.kind === "existing" ? input.groupTarget.groupId : undefined,
  });
  const args = keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupKey });
  return {
    args,
    roomId,
    joinToken,
    roomKey,
    groupKey,
    async send(): Promise<{ view: AssignmentRoomView; roomKey: Uint8Array }> {
      const view = actorRpcValue(await actor.client.rpc("create_keyed_assignment_room", args), decodeAssignmentRoomView);
      return { view, roomKey };
    },
  };
}

/**
 * A keyed room the host closed for review: one shared item split evenly
 * between the host, the account joiners and the anonymous guests, in that
 * order. Member tokens follow the joiner order.
 */
export async function closedActorRoom(host: E2eeActor, input: {
  hostName: string;
  groupTarget: AssignmentGroupTarget;
  accounts: readonly E2eeActor[];
  guests: readonly string[];
  anon: SupabaseClient<Database>;
}) {
  const room = await prepareActorKeyedRoom(host, {
    groupTarget: input.groupTarget,
    header: { title: "Rodízio", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
    items: [{ description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 6_000, totalPriceCents: 6_000 }],
    participants: [{ id: crypto.randomUUID(), displayName: input.hostName, userId: host.userId }],
  });
  const { view } = await room.send();
  const participantIds = [view.room.selfParticipantId];
  const memberTokens: string[] = [];
  const joiners = [
    ...input.accounts.map(({ client }) => ({ client, displayName: "" })),
    ...input.guests.map((displayName) => ({ client: input.anon, displayName })),
  ];
  for (const { client, displayName } of joiners) {
    const token = `armm1_${toBase64Url(randomBytes(32))}`;
    const joined = actorRpcValue(await client.rpc("join_assignment_room", {
      p_room_id: room.roomId, p_join_token: room.joinToken, p_member_token: token, p_display_name: displayName,
    }), decodeAssignmentRoomView);
    participantIds.push(joined.room.selfParticipantId);
    memberTokens.push(token);
  }
  const [item] = view.room.items;
  const claimed = actorRpcValue(await host.client.rpc("set_assignment_room_item_claims", {
    p_room_id: room.roomId, p_item_id: item.id, p_expected_item_revision: item.revision,
    p_claims: participantIds.map((participantId) => ({ participantId, ticks: ROOM_TICKS_PER_UNIT / participantIds.length })),
  }), decodeAssignmentRoomView);
  const closed = actorRpcValue(await host.client.rpc("close_assignment_room", {
    p_room_id: room.roomId, p_expected_revision: claimed.room.revision,
  }), decodeAssignmentRoomView);
  if (closed.role !== "host") throw new Error("expected the host view of the closed room");
  return { roomId: room.roomId, roomKey: room.roomKey, memberTokens, view: closed };
}

export type ActorRoomSlot = { participantId: string; memberToken: string };

/**
 * A keyed room the host drives one step at a time. Each step keeps the
 * snapshot it returned, so the next host write sends current revisions.
 */
export async function openActorRoom(host: E2eeActor, input: Omit<CreateAssignmentRoomInput, "participants"> & {
  hostName: string;
  named?: CreateAssignmentRoomInput["participants"];
}) {
  const prepared = await prepareActorKeyedRoom(host, {
    groupTarget: input.groupTarget,
    header: input.header,
    items: input.items,
    participants: [{ id: crypto.randomUUID(), displayName: input.hostName, userId: host.userId }, ...input.named ?? []],
  });
  const { view } = await prepared.send();
  if (view.role !== "host") throw new Error("expected the host view of the new room");
  const { roomId, joinToken, roomKey } = prepared;
  let snapshot = view.room;
  function track(next: AssignmentRoomView): AssignmentRoomView {
    snapshot = next.room;
    return next;
  }
  return {
    roomId, joinToken, roomKey, opened: view, hostParticipantId: view.room.selfParticipantId,
    snapshot: () => snapshot,
    track,
    async join(client: SupabaseClient<Database>, displayName = ""): Promise<ActorRoomSlot> {
      const memberToken = randomMemberToken();
      const joined = track(actorRpcValue(await client.rpc("join_assignment_room", {
        p_room_id: roomId, p_join_token: joinToken, p_member_token: memberToken, p_display_name: displayName,
      }), decodeAssignmentRoomView));
      return { participantId: joined.room.selfParticipantId, memberToken };
    },
    async enter(client: SupabaseClient<Database>): Promise<ActorRoomSlot> {
      const memberToken = randomMemberToken();
      const entered = track(actorRpcValue(await client.rpc("enter_group_assignment_room", {
        p_room_id: roomId, p_member_token: memberToken,
      }), decodeAssignmentRoomView));
      return { participantId: entered.room.selfParticipantId, memberToken };
    },
    async claim(itemIndex: number, claims: ReadonlyArray<{ participantId: string; ticks: number }>): Promise<HostRoomView> {
      const item = snapshot.items[itemIndex];
      const claimed = track(actorRpcValue(await host.client.rpc("set_assignment_room_item_claims", {
        p_room_id: roomId, p_item_id: item.id, p_expected_item_revision: item.revision,
        p_claims: claims.map(({ participantId, ticks }) => ({ participantId, ticks })),
      }), decodeAssignmentRoomView));
      if (claimed.role !== "host") throw new Error("expected the host view of the claimed room");
      return claimed;
    },
    async close(): Promise<HostRoomView> {
      const closed = track(actorRpcValue(await host.client.rpc("close_assignment_room", {
        p_room_id: roomId, p_expected_revision: snapshot.revision,
      }), decodeAssignmentRoomView));
      if (closed.role !== "host") throw new Error("expected the host view of the closed room");
      return closed;
    },
  };
}
