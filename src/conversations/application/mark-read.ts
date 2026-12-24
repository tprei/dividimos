import { rpcVoid } from "@/shared/backend/rpc";
import { loadGroup } from "@/groups/application/load-group";
import { rollbackAndReconcile } from "@/shared/backend/rollback";

export async function markRead(groupId: string, lastReadMessageId: string): Promise<void> {
  try {
    await rpcVoid("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: lastReadMessageId,
    });
    await loadGroup(groupId);
  } catch (error) {
    rollbackAndReconcile([], groupId, error, loadGroup);
  }
}
