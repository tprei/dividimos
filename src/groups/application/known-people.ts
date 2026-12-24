import type { GroupSnapshot } from "@/groups/domain/group";
import type { UserProfile } from "@/people/domain/person";
import type { AppState } from "@/stores/app-store";

export function selectKnownUser(state: AppState, userId: string): UserProfile | null {
  for (const id of state.groupOrder) {
    const snapshot = state.groups[id];
    if (!snapshot) continue;
    const member = snapshot.members.find((candidate) => candidate.userId === userId);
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
    for (const former of snapshot.formerMembers) {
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
    const mine = snapshot.members.some(
      (candidate) => candidate.userId === meId && candidate.status === "accepted",
    );
    const theirs = snapshot.members.some(
      (candidate) => candidate.userId === userId && candidate.status === "accepted",
    );
    if (mine && theirs) shared.push(snapshot);
  }
  return shared;
}

export function rankKnownPeople(
  groups: Record<string, GroupSnapshot>,
  groupOrder: readonly string[],
  meId: string,
  blockedUsers: readonly UserProfile[],
): UserProfile[] {
  const blocked = new Set(blockedUsers.map((user) => user.id));
  const known = new Map<string, { profile: UserProfile; firstSeen: number; snapshots: number }>();

  const record = (profile: UserProfile, firstSeen: number) => {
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
    const mine = snapshot.members.find((candidate) => candidate.userId === meId);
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
