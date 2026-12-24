import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { rpc } from "@/lib/sync/client";
import { refreshGroup } from "./refresh-group";
import { retryOnIncompleteWraps } from "@/lib/sync/incomplete-wraps";
import { syncKeyrings } from "@/lib/sync/keyring";
import { inviteeWraps } from "@/lib/sync/keyring-invite";
import { notify } from "@/lib/sync/mutation-outcome";

export async function inviteMember(groupId: string, userId: string): Promise<MutationAck> {
  const ack = await retryOnIncompleteWraps(async () => {
    const wraps = await inviteeWraps({ groupId, inviteeId: userId });
    return rpc("invite_member", { p_group_id: groupId, p_user_id: userId, p_wraps: wraps }, decodeMutationAck);
  }, syncKeyrings);
  void refreshGroup(groupId);
  notify(ack.eventId);
  return ack;
}
