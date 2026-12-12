import { rankKnownPeople } from "@/stores/app-selectors";
import type { UserProfile } from "@/types";
import type { GroupSnapshot, UserProfile as LedgerUserProfile } from "@/types/ledger";

const MAX_VOICE_PEOPLE = 100;

export function voicePeople(
  selectedGroup: GroupSnapshot | null,
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string | null,
  blockedUsers: readonly LedgerUserProfile[],
): UserProfile[] {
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
