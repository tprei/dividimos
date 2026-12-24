import { rankKnownPeople } from "@/groups/application/known-people";
import type { Person } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";

const MAX_VOICE_PEOPLE = 100;

export function voicePeople(
  selectedGroup: GroupSnapshot | null,
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string | null,
  blockedUsers: readonly Person[],
): Person[] {
  if (selectedGroup) {
    return selectedGroup.members.map((member) => member.user);
  }
  if (meId === null) return [];
  return rankKnownPeople(groups, groupOrder, meId, blockedUsers).slice(0, MAX_VOICE_PEOPLE);
}
