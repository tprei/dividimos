import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";

export function memberOf(snapshot: GroupSnapshot, userId: string | null | undefined): GroupMember | undefined {
  return snapshot.members.find((member) => member.userId === userId);
}

export function isAcceptedMember(snapshot: GroupSnapshot, userId: string | null | undefined): boolean {
  return memberOf(snapshot, userId)?.status === "accepted";
}

export function acceptedIn(members: readonly GroupMember[] | undefined, viewerId: string): boolean {
  return members?.some((member) => member.userId === viewerId && member.status === "accepted") ?? false;
}
