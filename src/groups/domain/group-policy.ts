import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember, memberOf } from "@/groups/domain/membership";
import { groupNetCents } from "@/groups/domain/position";

export type GroupArchiveAction = "archive" | "unarchive" | "blocked_by_balance";

export function isGroupArchived(snapshot: GroupSnapshot): boolean {
  return snapshot.archivedAt !== null;
}

export function isGroupDisplayedArchived(snapshot: GroupSnapshot, meId: string): boolean {
  return isGroupArchived(snapshot) && groupNetCents(snapshot, meId) === 0;
}

export function groupArchiveAction(
  snapshot: GroupSnapshot,
  meId: string,
): GroupArchiveAction | null {
  const mine = memberOf(snapshot.members, meId);
  if (mine?.status !== "accepted") return null;
  if (isGroupArchived(snapshot)) return "unarchive";
  return groupNetCents(snapshot, meId) === 0 ? "archive" : "blocked_by_balance";
}

export function canDeleteGroup(snapshot: GroupSnapshot, meId: string): boolean {
  return (
    snapshot.group.creatorId === meId &&
    snapshot.financialHistorySharedAt === null &&
    snapshot.balances.length === 0
  );
}

export function canInviteToGroup(snapshot: GroupSnapshot, meId: string | null): boolean {
  if (meId === null) return false;
  return snapshot.group.creatorId === meId || isAcceptedMember(snapshot.members, meId);
}

export function canRemoveMember(snapshot: GroupSnapshot, meId: string, member: Pick<GroupMember, "userId">): boolean {
  return snapshot.group.creatorId === meId && member.userId !== meId;
}

/** The person who created a group cannot leave it, only delete it. */
export function canLeaveGroup(snapshot: GroupSnapshot, meId: string): boolean {
  return snapshot.group.creatorId !== meId && isAcceptedMember(snapshot.members, meId);
}
