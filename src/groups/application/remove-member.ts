import { assertSettledInGroup } from "@/groups/application/leave-group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { refreshGroup } from "./refresh-group";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { rotateGroupIfRequired } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";

export async function removeMember(groupId: string, userId: string): Promise<MutationAck> {
  await assertSettledInGroup(groupId, userId);
  const ack = await rpc("remove_member", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck);
  void refreshGroup(groupId);
  // The removed member still holds the current key; the remover moves the group past it now.
  void rotateGroupIfRequired(groupId).catch((error: unknown) => {
    logSyncFailure("[keyring] the group could not move to a new key after a removal:", error);
  });
  notify(ack.eventId, { groupId, kind: "member_removed" });
  return ack;
}
