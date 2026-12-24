import { refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { groupRefreshStarted } from "@/groups/application/group-read-connections";

export function refreshGroup(groupId: string): Promise<void> {
  groupRefreshStarted.call(groupId);
  return refreshLedgerProjection(groupId);
}
