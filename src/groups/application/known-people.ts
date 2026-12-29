import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import type { AppState } from "@/store/app-store";
import { departedMembersOf, memberOf, isAcceptedMember } from "@/groups/domain/membership";

export function selectKnownUser(state: AppState, userId: string): Person | null {
  for (const id of state.groupOrder) {
    const snapshot = state.groups[id];
    if (!snapshot) continue;
    const member = memberOf(snapshot.members, userId);
    if (member) return member.user;
  }
  for (const id of state.groupOrder) {
    const snapshot = state.groups[id];
    if (!snapshot) continue;
    if (snapshot.dmCounterparty?.id === userId) return snapshot.dmCounterparty;
  }
  for (const id of state.groupOrder) {
    const snapshot = state.groups[id];
    if (!snapshot) continue;
    for (const former of departedMembersOf(snapshot)) {
      if (former.id === userId) return former;
    }
  }
  for (const user of state.blockedUsers) {
    if (user.id === userId) return user;
  }
  return null;
}

export function sharedGroupsWith(
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string,
  userId: string,
): GroupSnapshot[] {
  const shared: GroupSnapshot[] = [];
  for (const id of groupOrder) {
    const snapshot = groups[id];
    if (!snapshot || snapshot.group.kind !== "group") continue;
    const mine = isAcceptedMember(snapshot.members, meId);
    const theirs = isAcceptedMember(snapshot.members, userId);
    if (mine && theirs) shared.push(snapshot);
  }
  return shared;
}

export function rankKnownPeople(
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string,
  blockedUsers: readonly Person[],
): Person[] {
  const blocked = new Set(blockedUsers.map((user) => user.id));
  const known = new Map<string, { profile: Person; firstSeen: number; snapshots: number }>();

  const record = (profile: Person, firstSeen: number) => {
    if (profile.id === meId || blocked.has(profile.id)) return;
    const existing = known.get(profile.id);
    if (existing) {
      existing.snapshots += 1;
      return;
    }
    known.set(profile.id, { profile, firstSeen, snapshots: 1 });
  };

  for (const [index, id] of groupOrder.entries()) {
    const snapshot = groups[id];
    if (!snapshot) continue;
    const mine = memberOf(snapshot.members, meId);
    if (!mine || mine.status !== "accepted") continue;
    if (snapshot.group.kind === "dm") {
      const counterpart = snapshot.members.find((candidate) => candidate.userId !== meId);
      const profile = counterpart ? counterpart.user : snapshot.dmCounterparty;
      if (profile) record(profile, index);
      continue;
    }
    for (const candidate of snapshot.members) {
      if (candidate.status !== "accepted") continue;
      record(candidate.user, index);
    }
  }

  return [...known.values()]
    .sort((a, b) => {
      if (a.firstSeen !== b.firstSeen) return a.firstSeen - b.firstSeen;
      if (a.snapshots !== b.snapshots) return b.snapshots - a.snapshots;
      return a.profile.name.localeCompare(b.profile.name, "pt-BR");
    })
    .map((entry) => entry.profile);
}

export function rankInvitablePeople({
  groups,
  groupOrder,
  meId,
  blockedUsers,
  members,
}: {
  groups: Record<string, GroupSnapshot>;
  groupOrder: readonly string[];
  meId: string;
  blockedUsers: readonly Person[];
  members: readonly GroupMember[];
}): Person[] {
  const alreadyInGroup = new Set(members.map((member) => member.userId));
  const shared = groupOrder.filter((id) => {
    const snapshot = groups[id];
    if (!snapshot) return false;
    return snapshot.group.kind !== "dm" || snapshot.members.some((member) => member.userId !== meId);
  });
  return rankKnownPeople(groups, shared, meId, blockedUsers).filter((person) => !alreadyInGroup.has(person.id));
}
