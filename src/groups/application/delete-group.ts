import { GroupIdSchema } from "@/groups/application/create-group";
import { freshConfirmedLedger } from "@/groups/application/leave-group";
import { balancesOf } from "@/ledger/domain/fold";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { decodeWire } from "@/shared/kernel/wire";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

export async function deleteGroup(groupId: string): Promise<void> {
  const generation = getAuthGeneration();
  if (balancesOf(await freshConfirmedLedger(groupId)).length > 0) throw new RequestError("outstanding_balance");
  await rpc("delete_group", { p_group_id: groupId }, (raw) => decodeWire(GroupIdSchema, raw));
  if (getAuthGeneration() !== generation) return;
  useAppStore.getState().removeGroup(groupId);
}
