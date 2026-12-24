import { selectGroupDisplayedArchived } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { AppState } from "@/store/app-store";
import { memberOf } from "@/groups/domain/membership";

interface PendingInvitationsCache {
  groups: Record<string, GroupSnapshot>;
  meId: string | null;
  snapshots: GroupSnapshot[];
}

let pendingInvitationsCache: PendingInvitationsCache | null = null;

export function selectPendingInvitations(state: AppState): GroupSnapshot[] {
  const meId = state.me?.id ?? null;
  if (
    pendingInvitationsCache &&
    pendingInvitationsCache.groups === state.groups &&
    pendingInvitationsCache.meId === meId
  ) {
    return pendingInvitationsCache.snapshots;
  }
  const snapshots: GroupSnapshot[] = [];
  if (meId !== null) {
    for (const groupId of state.groupOrder) {
      const snapshot = state.groups[groupId];
      if (!snapshot) continue;
      const member = memberOf(snapshot.members, meId);
      if (member?.status !== "invited") continue;
      snapshots.push(snapshot);
    }
  }
  pendingInvitationsCache = { groups: state.groups, meId, snapshots };
  return snapshots;
}

export interface PendingInvitation {
  groupId: string;
  kind: "group" | "dm";
  title: string;
  inviter: { id: string; name: string; avatarUrl: string | null } | null;
}

export function invitationOf(snapshot: GroupSnapshot, meId: string): PendingInvitation {
  const inviter = memberOf(snapshot.members, memberOf(snapshot.members, meId)?.invitedBy)?.user;
  return {
    groupId: snapshot.group.id,
    kind: snapshot.group.kind === "dm" ? "dm" : "group",
    title: groupNameOf(snapshot, meId),
    inviter: inviter ? { id: inviter.id, name: inviter.name, avatarUrl: inviter.avatarUrl } : null,
  };
}

let invitationsCache: { snapshots: GroupSnapshot[]; invitations: PendingInvitation[] } | null = null;

export function selectInvitations(state: AppState): PendingInvitation[] {
  const snapshots = selectPendingInvitations(state);
  if (invitationsCache?.snapshots === snapshots) return invitationsCache.invitations;
  const meId = state.me?.id;
  const invitations = meId === undefined ? [] : snapshots.map((snapshot) => invitationOf(snapshot, meId));
  invitationsCache = { snapshots, invitations };
  return invitations;
}

export interface GroupListSections {
  active: GroupSnapshot[];
  archived: GroupSnapshot[];
  archivedUnreadCount: number;
}

const EMPTY_GROUP_LIST_SECTIONS: GroupListSections = {
  active: [],
  archived: [],
  archivedUnreadCount: 0,
};

interface GroupListSectionsCache {
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
  meId: string | null;
  sections: GroupListSections;
}

let groupListSectionsCache: GroupListSectionsCache | null = null;

export function selectGroupListSections(state: AppState): GroupListSections {
  const meId = state.me?.id ?? null;
  if (meId === null) return EMPTY_GROUP_LIST_SECTIONS;
  if (
    groupListSectionsCache &&
    groupListSectionsCache.groups === state.groups &&
    groupListSectionsCache.ledgerRead === state.ledgerRead &&
    groupListSectionsCache.meId === meId
  ) {
    return groupListSectionsCache.sections;
  }
  const active: GroupSnapshot[] = [];
  const archived: GroupSnapshot[] = [];
  let archivedUnreadCount = 0;
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (!snapshot || snapshot.group.kind !== "group") continue;
    const member = memberOf(snapshot.members, meId);
    if (member?.status !== "accepted") continue;
    if (selectGroupDisplayedArchived(state, snapshot)) {
      archived.push(snapshot);
      if (snapshot.unreadCount > 0) archivedUnreadCount += 1;
    } else {
      active.push(snapshot);
    }
  }
  const sections = { active, archived, archivedUnreadCount };
  groupListSectionsCache = { groups: state.groups, ledgerRead: state.ledgerRead, meId, sections };
  return sections;
}

/**
 * Display name for a group. A DM is shown as the counterparty's name, because
 * "conversa com Ana" is what the user calls it, not the stored group name.
 */
export function groupNameOf(
  snapshot: GroupSnapshot | undefined,
  meId: string,
): string {
  if (!snapshot) return "";
  if (snapshot.group.kind === "dm") {
    const other = snapshot.members.find((m) => m.userId !== meId);
    if (other) return other.user.name;
    return snapshot.dmCounterparty?.name ?? snapshot.group.name;
  }
  return snapshot.group.name;
}
