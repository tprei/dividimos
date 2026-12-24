import { otherAcceptedMembers } from "@/groups/domain/membership";
import { displayNames } from "@/people/domain/display-name";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { GroupSnapshot } from "@/groups/domain/group";

/**
 * Display name for a group. A DM is shown as the counterparty's name, because
 * "conversa com Ana" is what the user calls it, not the stored group name.
 */
export function getGroupName(
  groupId: string,
  groups: Record<string, GroupSnapshot>,
  meId: string | undefined,
): string {
  const snapshot = groups[groupId];
  if (!snapshot) return "Grupo";
  if (snapshot.group.kind === "dm") {
    const counterparty = snapshot.members.find((m) => m.user.id !== meId);
    return counterparty?.user.name ?? snapshot.group.name;
  }
  return snapshot.group.name;
}

const LOCKED_NAME_LIMIT = 3;

export function lockedGroupName(snapshot: GroupSnapshot, meId: string | undefined): string {
  const others = otherAcceptedMembers(snapshot.members, meId).map((member) => member.user);
  if (snapshot.group.kind === "dm" || others.length === 0) return snapshot.group.name;
  const names = [...displayNames(others, { style: "short" }).values()];
  const shown = names.length > LOCKED_NAME_LIMIT
    ? [...names.slice(0, LOCKED_NAME_LIMIT - 1), `mais ${names.length - LOCKED_NAME_LIMIT + 1}`]
    : names;
  return `Grupo com ${new Intl.ListFormat("pt-BR").format(shown)}`;
}

export function guestOf(group: GroupSnapshot, guestId: string): GroupGuest | undefined {
  return group.guests.find((guest) => guest.id === guestId) ?? group.formerGuests.find((guest) => guest.id === guestId);
}

export interface GroupPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
  isGuest: boolean;
}

/** A member or guest, past ones included, as their avatar needs them. Null for someone the group never listed. */
export function personIn(group: GroupSnapshot | undefined, id: string): GroupPerson | null {
  if (!group) return null;
  const user =
    group.members.find((member) => member.userId === id)?.user ??
    group.formerMembers?.find((former) => former.id === id);
  if (user) return { id, name: user.name, avatarUrl: user.avatarUrl, isBot: user.isBot, isGuest: false };
  const guest = guestOf(group, id);
  return guest ? { id, name: guest.displayName, avatarUrl: null, isBot: false, isGuest: true } : null;
}

/** "1 pessoa", "5 pessoas": accepted members and guests. */
export function groupSizeLabel(group: GroupSnapshot): string {
  const count = group.members.filter((member) => member.status === "accepted").length + group.guests.length;
  return count === 1 ? "1 pessoa" : `${count} pessoas`;
}

/**
 * Resolver from a participant id to the name event copy should use. Members
 * and guests of the event's own group win; other groups are a fallback for
 * actors who have since left. Self resolves to the mid-sentence "você";
 * callers capitalize it with sentenceStart where it opens a sentence.
 */
export function makeNameOf(
  groupId: string,
  groups: Record<string, GroupSnapshot>,
  meId: string | undefined,
): (userId: string) => string {
  return (userId: string) => {
    if (userId && userId === meId) return "você";
    const currentGroup = groups[groupId];
    if (currentGroup) {
      const member = currentGroup.members.find((m) => m.user.id === userId);
      if (member) return member.user.name;
      const guest = guestOf(currentGroup, userId);
      if (guest) return guest.displayName;
    }
    for (const group of Object.values(groups)) {
      const member = group.members.find((m) => m.user.id === userId);
      if (member) return member.user.name;
      const guest = guestOf(group, userId);
      if (guest) return guest.displayName;
    }
    return "alguém";
  };
}
