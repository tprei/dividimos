import type { SupabaseClient } from "@supabase/supabase-js";
import { ROOM_TICKS_PER_UNIT, buildAssignmentExpense } from "@/lib/assignment-room-money";
import { toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";
import type { RoomBillIndex } from "@/lib/e2ee/room-bill";
import { decodeAssignmentRoomView, type RoomFinalizationParticipant } from "@/lib/ledger/decode-assignment-room";
import { buildFactPayloads } from "@/lib/ledger/facts/build";
import type { ContentV1, MoneyV1 } from "@/lib/ledger/facts/types";
import { LedgerError } from "@/lib/sync/errors";
import type { AssignmentBillBreakdown, AssignmentGroupTarget, AssignmentRoomView } from "@/types/assignment-room";
import type { Database } from "@/types/database";
import type { ExpenseHeader, ExpenseItemPayload, ExpensePayerPayload, ExpensePayload } from "@/types/ledger";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue } from "./e2ee-actor-rpc";

function randomRoomToken(): string {
  return `armj1_${toBase64Url(randomBytes(32))}`;
}

type CreateKeyedRoomArgs = Database["public"]["Functions"]["create_keyed_assignment_room"]["Args"];

export type ActorKeyedRoomInput = {
  groupTarget: AssignmentGroupTarget;
  header: { title: string; occurredOn: string; serviceFeeBasisPoints: number; fixedFeeCents: number };
  items: ExpenseItemPayload[];
  participants: Array<{ id: string; displayName: string; userId: string | null }>;
};

/**
 * Seals a fresh room key for the host (owner wrap, plus the group wrap when
 * the room targets an existing group) and stages the exact keyed-creation
 * args, mirroring what the browser room flow will send.
 */
export async function prepareActorKeyedRoom(actor: E2eeActor, input: ActorKeyedRoomInput) {
  const roomId = crypto.randomUUID();
  const joinToken = randomRoomToken();
  const { roomKey, ownerKeyCt, groupKey } = await actor.sealRoomKey({
    roomId,
    groupId: input.groupTarget.kind === "existing" ? input.groupTarget.groupId : undefined,
  });
  const args: CreateKeyedRoomArgs = {
    p_room_id: roomId,
    p_group_target: input.groupTarget as CreateKeyedRoomArgs["p_group_target"],
    p_header: input.header as CreateKeyedRoomArgs["p_header"],
    p_items: input.items as CreateKeyedRoomArgs["p_items"],
    p_participants: input.participants as CreateKeyedRoomArgs["p_participants"],
    p_join_token: joinToken,
    p_room_owner_key_ct: toPgBytea(ownerKeyCt),
    p_group_room_key: groupKey === null ? null : { epoch: groupKey.epoch, ct: toPgBytea(groupKey.ct) },
  };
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

export type HostRoomView = Extract<AssignmentRoomView, { role: "host" }>;

export type RoomBinding = { roomParticipantId: string; kind: "user" | "guest"; participantId: string };

export type RoomFinalizePlan = {
  header: ExpenseHeader;
  payload: ExpensePayload;
  bindings: RoomBinding[];
  money: MoneyV1;
  content: ContentV1;
  bill: AssignmentBillBreakdown;
  participantIndexes: RoomBillIndex[];
};

/**
 * The host's finalization plan over the server's account-or-guest routes:
 * account slots keep their user, every other slot gets a guest id minted for
 * this attempt, and the bill follows the ledger order of the money.
 */
export function planRoomFinalize(
  view: HostRoomView,
  routes: readonly RoomFinalizationParticipant[],
  payers: readonly ExpensePayerPayload[],
): RoomFinalizePlan {
  const bindings = routes
    .map(({ roomParticipantId, userId }): RoomBinding => userId === null
      ? { roomParticipantId, kind: "guest", participantId: crypto.randomUUID() }
      : { roomParticipantId, kind: "user", participantId: userId })
    .sort((a, b) => (a.roomParticipantId < b.roomParticipantId ? -1 : 1));
  const active = view.room.participants.filter(({ removed }) => !removed);
  const participantRefs = active.map(({ id, displayName }) => {
    const binding = bindings.find(({ roomParticipantId }) => roomParticipantId === id);
    if (!binding) throw new LedgerError("stale_version");
    return {
      participantId: id,
      ref: binding.kind === "user"
        ? { kind: "user" as const, userId: binding.participantId }
        : { kind: "guest" as const, guestId: binding.participantId, displayName },
    };
  });
  const payload = buildAssignmentExpense({ ...view, participantRefs }, payers);
  if (!payload.ok) throw new LedgerError("invalid_payload", { cause: payload.issue });
  const header: ExpenseHeader = {
    title: view.room.title, merchantName: null, occurredOn: view.room.occurredOn, expenseType: "itemized",
    totalCents: view.room.totalCents, serviceFeeBasisPoints: view.room.serviceFeeBasisPoints,
    fixedFeeCents: view.room.fixedFeeCents,
  };
  const facts = buildFactPayloads({
    header, payload: payload.value, assignmentRoomId: view.room.id,
    mintGuestId: () => {
      throw new LedgerError("invalid_payload", { cause: "every room guest is routed before sealing" });
    },
  });
  if (!facts.ok) throw new LedgerError("invalid_payload", { cause: facts.issue });

  const participants: AssignmentBillBreakdown["participants"] = [];
  const participantIndexes: RoomBillIndex[] = [];
  facts.value.money.participants.forEach((participant, participantIndex) => {
    const ledgerId = participant.kind === "user" ? participant.userId : participant.guestId;
    const binding = bindings.find(({ participantId }) => participantId === ledgerId);
    const slot = active.find(({ id }) => id === binding?.roomParticipantId);
    if (!slot) throw new LedgerError("invalid_payload");
    participants.push({ participantIndex, displayName: slot.displayName, avatarUrl: slot.avatarUrl, isGuest: participant.kind === "guest" });
    participantIndexes.push({ roomParticipantId: slot.id, index: participantIndex });
  });
  const { money } = facts.value;
  const bill: AssignmentBillBreakdown = {
    status: "active", versionNo: 1, title: view.room.title, occurredOn: view.room.occurredOn,
    items: payload.value.items, itemAssignments: payload.value.itemAssignments, participants,
    shares: money.shares, payers: money.payers, totalCents: money.totalCents,
    serviceFeeBasisPoints: view.room.serviceFeeBasisPoints, fixedFeeCents: view.room.fixedFeeCents,
  };
  return { header, payload: payload.value, bindings, money, content: facts.value.content, bill, participantIndexes };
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
