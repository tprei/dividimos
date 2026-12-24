import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { refreshGroup } from "./refresh-group";
import { retryOnIncompleteWraps } from "@/keys/application/retry-incomplete-wraps";
import { syncKeyrings } from "@/keys/application/load-group-keys";
import { inviteeWraps } from "@/keys/application/share-group-key";
import { notify } from "@/notifications/application/announce-event";

export async function inviteMember(groupId: string, userId: string): Promise<MutationAck> {
  const ack = await retryOnIncompleteWraps(async () => {
    const wraps = await inviteeWraps({ groupId, inviteeId: userId });
    return rpc("invite_member", { p_group_id: groupId, p_user_id: userId, p_wraps: wraps }, decodeMutationAck);
  }, syncKeyrings);
  void refreshGroup(groupId);
  notify(ack.eventId);
  return ack;
}
