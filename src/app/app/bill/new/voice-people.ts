import { rankKnownPeople } from "@/stores/app-selectors";
import type { Person } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { UserProfile as LedgerUserProfile } from "@/people/domain/person";

const MAX_VOICE_PEOPLE = 100;

export function voicePeople(
  selectedGroup: GroupSnapshot | null,
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string | null,
  blockedUsers: readonly LedgerUserProfile[],
): Person[] {
  if (selectedGroup) {
    return selectedGroup.members.map((member) => ({
      id: member.user.id,
      handle: member.user.handle,
      name: member.user.name,
      avatarUrl: member.user.avatarUrl ?? undefined,
    }));
  }
  if (meId === null) return [];
  return rankKnownPeople(groups, groupOrder, meId, blockedUsers).slice(0, MAX_VOICE_PEOPLE);
}
