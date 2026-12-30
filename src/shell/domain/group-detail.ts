import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import { displayNames } from "@/people/domain/display-name";

export function isSoleAcceptedMember(snapshot: GroupSnapshot | undefined, meId: string | null): boolean {
  return (
    snapshot?.members.length === 1 && snapshot.members[0].userId === meId && snapshot.members[0].status === "accepted"
  );
}

export function rotationBlockerMemberName(
  members: readonly GroupMember[],
  blocker: { memberId: string | null } | null | undefined,
): string | null {
  const memberId = blocker?.memberId ?? null;
  if (memberId === null) return null;
  return (
    displayNames(
      members.map((member) => member.user),
      { style: "short" },
    ).get(memberId) ?? null
  );
}
