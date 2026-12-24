import { GroupIdSchema } from "@/groups/application/create-group";
import { freshConfirmedLedger } from "@/groups/application/leave-group";
import { balancesOf } from "@/ledger/domain/group-balances";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { decodeWire } from "@/shared/kernel/wire";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";

export async function deleteGroup(groupId: string): Promise<void> {
  const session = currentSession();
  if (balancesOf(await freshConfirmedLedger(groupId)).length > 0) throw new RequestError("outstanding_balance");
  await rpc("delete_group", { p_group_id: groupId }, (raw) => decodeWire(GroupIdSchema, raw));
  if (!session.isCurrent()) return;
  useAppStore.getState().removeGroup(groupId);
}
