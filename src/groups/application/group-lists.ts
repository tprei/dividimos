import { selectGroupDisplayedArchived } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { AppState } from "@/store/app-store";
import { memberOf } from "@/groups/domain/membership";
import { rememberLast } from "@/shared/kernel/remember-last";

export const selectPendingInvitations = rememberLast(
  (state: AppState) => [state.groups, state.me?.id],
  (state): GroupSnapshot[] => {
    const meId = state.me?.id;
    if (meId === undefined) return [];
    return state.groupOrder.flatMap((groupId) => {
      const snapshot = state.groups[groupId];
      return snapshot && memberOf(snapshot.members, meId)?.status === "invited" ? [snapshot] : [];
    });
  },
);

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

export const selectInvitations = rememberLast(
  (state: AppState) => [selectPendingInvitations(state)],
  (state): PendingInvitation[] => {
    const meId = state.me?.id;
    return meId === undefined ? [] : selectPendingInvitations(state).map((snapshot) => invitationOf(snapshot, meId));
  },
);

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

const sectionsOf = rememberLast(
  (state: AppState) => [state.groups, state.ledgerRead, state.me?.id],
  (state): GroupListSections => {
    const active: GroupSnapshot[] = [];
    const archived: GroupSnapshot[] = [];
    let archivedUnreadCount = 0;
    for (const groupId of state.groupOrder) {
      const snapshot = state.groups[groupId];
      if (!snapshot || snapshot.group.kind !== "group") continue;
      const member = memberOf(snapshot.members, state.me?.id);
      if (member?.status !== "accepted") continue;
      if (selectGroupDisplayedArchived(state, snapshot)) {
        archived.push(snapshot);
        if (snapshot.unreadCount > 0) archivedUnreadCount += 1;
      } else {
        active.push(snapshot);
      }
    }
    return { active, archived, archivedUnreadCount };
  },
);

export function selectGroupListSections(state: AppState): GroupListSections {
  return state.me ? sectionsOf(state) : EMPTY_GROUP_LIST_SECTIONS;
}

/**
 * Display name for a group. A DM is shown as the counterparty's name, because
 * "conversa com Ana" is what the user calls it, not the stored group name.
 */
export function groupNameOf(snapshot: GroupSnapshot | undefined, meId: string): string {
  if (!snapshot) return "";
  if (snapshot.group.kind === "dm") {
    const other = snapshot.members.find((m) => m.userId !== meId);
    if (other) return other.user.name;
    return snapshot.dmCounterparty?.name ?? snapshot.group.name;
  }
  return snapshot.group.name;
}
