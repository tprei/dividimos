import { GroupIdSchema } from "@/groups/application/create-group";
import { freshConfirmedLedger } from "@/groups/application/leave-group";
import { balancesOf } from "@/lib/ledger/facts/fold";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { decodeWire } from "@/lib/wire";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/stores/app-store";

export async function deleteGroup(groupId: string): Promise<void> {
  const generation = getAuthGeneration();
  if (balancesOf(await freshConfirmedLedger(groupId)).length > 0) throw new LedgerError("outstanding_balance");
  await rpc("delete_group", { p_group_id: groupId }, (raw) => decodeWire(GroupIdSchema, raw));
  if (getAuthGeneration() !== generation) return;
  useAppStore.getState().removeGroup(groupId);
}
