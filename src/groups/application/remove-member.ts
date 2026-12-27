import { assertSettledInGroup } from "@/groups/application/leave-group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember, memberOf } from "@/groups/domain/membership";
import { useAppStore } from "@/store/app-store";
import { loadGroup } from "./load-group";
import { RequestError, isUnknownOutcome, logSyncFailure } from "@/shared/kernel/request-error";
import { rotateGroupIfRequired } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";

export async function removeMember(groupId: string, userId: string): Promise<MutationAck | null> {
  const session = currentSession();
  await assertSettledInGroup(groupId, userId);
  let ack: MutationAck | null = null;
  try {
    ack = await withinDeadline(
      rpc("remove_member", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck),
    );
    void loadGroup(groupId);
  } catch (error) {
    const mayBeOut = isUnknownOutcome(error) || (error instanceof RequestError && error.code === "not_a_member");
    if (!mayBeOut || !session.isCurrent()) throw error;
    await loadGroup(groupId);
    const { me, groups } = useAppStore.getState();
    const members = groups[groupId]?.members;
    const removed = isAcceptedMember(members, me?.id) && memberOf(members, userId) === undefined;
    if (!session.isCurrent() || !removed) throw error;
  }
  // The removed member still holds the current key; the remover moves the group past it now.
  void rotateGroupIfRequired(groupId).catch((error: unknown) => {
    logSyncFailure("[keyring] the group could not move to a new key after a removal:", error);
  });
  if (ack !== null) notify(ack.eventId, { groupId, kind: "member_removed" });
  return ack;
}
