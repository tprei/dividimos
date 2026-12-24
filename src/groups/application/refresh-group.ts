import { refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { refreshOpenAssignmentRooms } from "@/rooms/application/load-rooms";

export function refreshGroup(groupId: string): Promise<void> {
  void refreshOpenAssignmentRooms(groupId);
  return refreshLedgerProjection(groupId);
}
