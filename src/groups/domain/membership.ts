import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";

type Members = readonly GroupMember[] | undefined;
type UserId = string | null | undefined;

export function memberOf(members: Members, userId: UserId): GroupMember | undefined {
  return members?.find((member) => member.userId === userId);
}

export function acceptedMember(members: Members, userId: UserId): GroupMember | undefined {
  const member = memberOf(members, userId);
  return member?.status === "accepted" ? member : undefined;
}

export function isAcceptedMember(members: Members, userId: UserId): boolean {
  return acceptedMember(members, userId) !== undefined;
}

export function acceptedMembers(members: Members): GroupMember[] {
  return members?.filter((member) => member.status === "accepted") ?? [];
}

export function departedMembersOf(group: Pick<GroupSnapshot, "formerMembers" | "departedMembers">): Person[] {
  return group.departedMembers ?? group.formerMembers;
}

export function otherAcceptedMembers(members: Members, meId: UserId): GroupMember[] {
  return acceptedMembers(members).filter((member) => member.userId !== meId);
}
