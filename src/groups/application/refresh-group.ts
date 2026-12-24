import { refreshLedgerProjection } from "@/groups/application/load-group";
import { groupRefreshStarted } from "@/groups/application/group-read-connections";

export function refreshGroup(groupId: string): Promise<void> {
  groupRefreshStarted.call(groupId);
  return refreshLedgerProjection(groupId);
}
