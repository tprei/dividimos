import { toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";
import { decodeAssignmentRoomView } from "@/lib/ledger/decode-assignment-room";
import type { AssignmentGroupTarget, AssignmentRoomView } from "@/types/assignment-room";
import type { Database } from "@/types/database";
import type { ExpenseItemPayload } from "@/types/ledger";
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
