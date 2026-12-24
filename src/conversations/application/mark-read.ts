import { rpcVoid } from "@/shared/backend/rpc";
import { refreshGroup } from "@/groups/application/refresh-group";
import { rollbackAndReconcile } from "@/shared/backend/rollback";

export async function markRead(groupId: string, lastReadMessageId: string): Promise<void> {
  try {
    await rpcVoid("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: lastReadMessageId,
    });
    await refreshGroup(groupId);
  } catch (error) {
    rollbackAndReconcile([], groupId, error, refreshGroup);
  }
}
