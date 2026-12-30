import { catchUpChat } from "@/conversations/application/catch-up-chat";
import { loadMissingMoney, lockedReadsOf } from "@/conversations/application/load-all-groups";
import { readGroup } from "@/groups/application/read-group";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { readInFlight } from "@/store/read-status";
import { currentSession } from "@/shared/backend/session";

/** Reads what the keys that arrived can open: one request for every group's money, and each chat that shows locked messages. */
export async function loadLockedGroups(): Promise<void> {
  const session = currentSession();
  await requestGroupKeys();
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined || !session.isCurrent()) return;
  const groupIds = acceptedGroupIds(viewerId);
  for (const groupId of groupIds) {
    if (lockedReadsOf(groupId).conversation) catchUpChat(groupId);
  }
  const locked = groupIds.filter((groupId) => lockedReadsOf(groupId).projection);
  if (locked.length === 0) return;
  // A group's own read under way may have left before the keys, and the read of every group leaves it alone.
  const reading = locked.filter((groupId) => readInFlight(groupReadKey(groupId)));
  await Promise.all([
    loadMissingMoney(),
    // Each failure is already published as that group's read status.
    ...reading.map((groupId) => readGroup(groupId).catch(() => undefined)),
  ]);
}
