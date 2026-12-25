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

export function invitedAgain(input: { held: Members; atRequest: Members; answered: Members; viewerId: UserId }): boolean {
  const heldMembership = acceptedMember(input.held, input.viewerId);
  const acceptedSinceRequest =
    acceptedMember(input.atRequest, input.viewerId)?.acceptedAt !== heldMembership?.acceptedAt;
  return heldMembership !== undefined
    && !acceptedSinceRequest
    && memberOf(input.answered, input.viewerId)?.status === "invited";
}

export function acceptedMembers(members: Members): GroupMember[] {
  return members?.filter((member) => member.status === "accepted") ?? [];
}

export function membersInOrder(snapshot: Pick<GroupSnapshot, "group" | "members">, meId: UserId): GroupMember[] {
  const place = (member: GroupMember) => {
    if (member.userId === meId) return 0;
    if (member.userId === snapshot.group.creatorId) return 1;
    return member.status === "accepted" ? 2 : 3;
  };
  return [...snapshot.members].sort(
    (a, b) => place(a) - place(b) || a.user.name.localeCompare(b.user.name, "pt-BR"),
  );
}

export function departedMembersOf(group: Pick<GroupSnapshot, "formerMembers" | "departedMembers">): Person[] {
  return group.departedMembers ?? group.formerMembers;
}

export function claimerOf(
  group: Pick<GroupSnapshot, "members" | "formerMembers" | "departedMembers" | "formerGuests"> | null,
  guestId: string,
): Person | undefined {
  const claimerId = group?.formerGuests.find((guest) => guest.id === guestId)?.claimedBy;
  if (group === null || claimerId === undefined) return undefined;
  return (
    memberOf(group.members, claimerId)?.user ?? departedMembersOf(group).find((person) => person.id === claimerId)
  );
}

export function otherAcceptedMembers(members: Members, meId: UserId): GroupMember[] {
  return acceptedMembers(members).filter((member) => member.userId !== meId);
}
