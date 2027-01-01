import { rankKnownPeople } from "@/groups/application/known-people";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";

const MAX_VOICE_PEOPLE = 100;

/** Somebody a spoken name can be. Only a guest the group already has comes with a label. */
export type VoiceCandidate = Person & { guestLabel?: string };

/** Two guests with the same name get labels that tell them apart. */
export function voiceGuests(group: GroupSnapshot | undefined): VoiceCandidate[] {
  const guests = group?.guests.map(({ id, displayName }) => ({ id, name: displayName, isGuest: true })) ?? [];
  const labels = displayNames(guests, { style: "full" });
  return guests.map(({ id, name }) => ({
    id,
    name,
    handle: "",
    avatarUrl: null,
    isBot: false,
    guestLabel: labels.get(id) ?? name,
  }));
}

export function voicePeople(
  selectedGroup: GroupSnapshot | null,
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string | null,
  blockedUsers: readonly Person[],
): VoiceCandidate[] {
  if (selectedGroup) {
    return [...selectedGroup.members.map((member) => member.user), ...voiceGuests(selectedGroup)];
  }
  if (meId === null) return [];
  return rankKnownPeople(groups, groupOrder, meId, blockedUsers).slice(0, MAX_VOICE_PEOPLE);
}
