import { selectDebtRows } from "@/lib/ledger/debt-rows";
import {
  selectHomeRecentBills as selectHistoryBills,
  type RecentBillItem,
} from "@/expenses/application/expense-rows";
import { formatOccurredOn } from "@/lib/datetime";
import { groupNameOf, selectPendingInvitations } from "@/groups/application/group-lists";
import { selectGroupDisplayedArchived } from "@/groups/application/money-read";
import type { AppState } from "@/stores/app-store";
import type { AssignmentRoomSummary, OpenAssignmentRoom } from "@/types/assignment-room";
import { displayNames } from "@/lib/people";
import type { GroupSnapshot } from "@/groups/domain/group";

type HomeMode = "first-use" | "outstanding" | "settled";
let recentCache: {
  groups: AppState["groups"];
  ledgerRead: AppState["ledgerRead"];
  expenses: AppState["expenses"];
  history: AppState["myExpenses"];
  me: AppState["me"];
  rows: RecentBillItem[];
} | null = null;

export function selectHomeRecentBills(state: AppState): RecentBillItem[] {
  const previous = recentCache;
  if (
    previous &&
    previous.groups === state.groups &&
    previous.ledgerRead === state.ledgerRead &&
    previous.expenses === state.expenses &&
    previous.history === state.myExpenses &&
    previous.me === state.me
  )
    return previous.rows;

  const rows: RecentBillItem[] = [];
  const seen = new Set<string>();
  if (state.me) {
    const recent = Object.values(state.groups).flatMap(
      (group) =>
        selectGroupDisplayedArchived(state, group)
          ? []
          : group.recentExpenses.map((expense) => ({ expense, group }))
    );
    recent.sort((a, b) =>
      b.expense.createdAt.localeCompare(a.expense.createdAt)
    );
    for (const { expense, group } of recent) {
      if (rows.length === 3) break;
      if (expense.status === "deleted" || seen.has(expense.id)) continue;
      seen.add(expense.id);
      rows.push({
        id: expense.id,
        title: expense.title,
        totalCents: expense.totalCents,
        occurredOn: formatOccurredOn(expense.occurredOn),
        groupName: groupNameOf(group, state.me.id),
      });
    }
  }
  if (rows.length < 3) {
    for (const bill of selectHistoryBills(state)) {
      if (rows.length === 3) break;
      if (!seen.has(bill.id)) rows.push(bill);
    }
  }
  recentCache = {
    groups: state.groups,
    ledgerRead: state.ledgerRead,
    expenses: state.expenses,
    history: state.myExpenses,
    me: state.me,
    rows,
  };
  return rows;
}

export function selectHomeMode(state: AppState): HomeMode {
  const rows = selectDebtRows(state);
  if (rows.length > 0) {
    return "outstanding";
  }

  const meId = state.me?.id ?? null;
  let hasAcceptedGroup = false;
  if (meId !== null) {
    for (const snapshot of Object.values(state.groups)) {
      if (!snapshot || snapshot.group.kind !== "group") continue;
      const member = snapshot.members.find((m) => m.userId === meId);
      if (member?.status === "accepted") {
        hasAcceptedGroup = true;
        break;
      }
    }
  }

  const hasLoadedExpenses = state.myExpenses.ids.length > 0;
  if (!hasAcceptedGroup && !hasLoadedExpenses) {
    return "first-use";
  }

  return "settled";
}

export interface OpenRoomCardItem {
  room: OpenAssignmentRoom;
  placeLabel: string;
}

export interface HomeInvitationItem {
  groupId: string;
  kind: "group" | "dm";
  title: string;
  inviter: { id: string; name: string; avatarUrl: string | null } | null;
}

let openRoomsCache: {
  groups: AppState["groups"];
  ledgerRead: AppState["ledgerRead"];
  roomsByGroupId: AppState["openAssignmentRoomsByGroupId"];
  me: AppState["me"];
  blockedUsers: AppState["blockedUsers"];
  items: OpenRoomCardItem[];
} | null = null;

export function selectOpenRoomsFromOthers(state: AppState): OpenRoomCardItem[] {
  const previous = openRoomsCache;
  if (
    previous &&
    previous.groups === state.groups &&
    previous.ledgerRead === state.ledgerRead &&
    previous.roomsByGroupId === state.openAssignmentRoomsByGroupId &&
    previous.me === state.me &&
    previous.blockedUsers === state.blockedUsers
  )
    return previous.items;

  const items: OpenRoomCardItem[] = [];
  const meId = state.me?.id;
  if (meId !== undefined) {
    const blockedIds = new Set(state.blockedUsers.map((user) => user.id));
    for (const group of Object.values(state.groups)) {
      if (selectGroupDisplayedArchived(state, group)) continue;
      const rooms = state.openAssignmentRoomsByGroupId[group.group.id];
      if (rooms === undefined) continue;
      for (const room of rooms) {
        if (room.status !== "open" || room.host.id === meId) continue;
        if (!room.joined && blockedIds.has(room.host.id)) continue;
        items.push({
          room,
          placeLabel: group.group.kind === "dm" ? "Conversa" : groupNameOf(group, meId),
        });
      }
    }
    items.sort(
      (a, b) =>
        b.room.createdAt.localeCompare(a.room.createdAt) ||
        b.room.id.localeCompare(a.room.id),
    );
  }
  openRoomsCache = {
    groups: state.groups,
    ledgerRead: state.ledgerRead,
    roomsByGroupId: state.openAssignmentRoomsByGroupId,
    me: state.me,
    blockedUsers: state.blockedUsers,
    items,
  };
  return items;
}

export type HomeRoomCardItem = {
  hostLabel: string;
  placeLabel: string;
} & (
  | { kind: "hosted"; room: AssignmentRoomSummary }
  | { kind: "open"; room: OpenAssignmentRoom }
);

let homeRoomsCache: {
  openRooms: OpenRoomCardItem[];
  hostedRooms: AppState["hostedAssignmentRooms"];
  groups: AppState["groups"];
  me: AppState["me"];
  items: HomeRoomCardItem[];
} | null = null;

export function selectHomeRooms(state: AppState): HomeRoomCardItem[] {
  const openRooms = selectOpenRoomsFromOthers(state);
  const previous = homeRoomsCache;
  if (
    previous &&
    previous.openRooms === openRooms &&
    previous.hostedRooms === state.hostedAssignmentRooms &&
    previous.groups === state.groups &&
    previous.me === state.me
  )
    return previous.items;

  const items: HomeRoomCardItem[] = [];
  if (state.me) {
    const hostNames = displayNames(openRooms.map(({ room }) => room.host), { style: "short" });
    for (const room of state.hostedAssignmentRooms) {
      let placeLabel: string;
      if (room.groupId === null) {
        placeLabel = "Sem grupo";
      } else {
        placeLabel = groupNameOf(state.groups[room.groupId], state.me.id) || "Grupo";
      }
      items.push({ kind: "hosted", room, hostLabel: "Você", placeLabel });
    }
    for (const { room, placeLabel } of openRooms) {
      items.push({
        kind: "open",
        room,
        hostLabel: hostNames.get(room.host.id) ?? room.host.name,
        placeLabel,
      });
    }
    items.sort((a, b) =>
      b.room.createdAt.localeCompare(a.room.createdAt) || b.room.id.localeCompare(a.room.id),
    );
  }
  homeRoomsCache = {
    openRooms,
    hostedRooms: state.hostedAssignmentRooms,
    groups: state.groups,
    me: state.me,
    items,
  };
  return items;
}

let invitationsCache: {
  snapshots: GroupSnapshot[];
  invitations: HomeInvitationItem[];
} | null = null;

const EMPTY_INVITATIONS: HomeInvitationItem[] = [];

export function selectHomeInvitations(state: AppState): HomeInvitationItem[] {
  const snapshots = selectPendingInvitations(state);
  const previous = invitationsCache;
  if (previous && previous.snapshots === snapshots) {
    return previous.invitations;
  }
  const meId = state.me?.id ?? null;
  if (meId === null || snapshots.length === 0) {
    invitationsCache = { snapshots, invitations: EMPTY_INVITATIONS };
    return EMPTY_INVITATIONS;
  }
  const invitations = snapshots.map((snapshot) => {
    const member = snapshot.members.find((m) => m.userId === meId);
    const inviterProfile = member?.invitedBy
      ? snapshot.members.find((m) => m.userId === member.invitedBy)?.user
      : undefined;
    return {
      groupId: snapshot.group.id,
      kind: snapshot.group.kind === "dm" ? ("dm" as const) : ("group" as const),
      title: groupNameOf(snapshot, meId),
      inviter: inviterProfile
        ? {
            id: inviterProfile.id,
            name: inviterProfile.name,
            avatarUrl: inviterProfile.avatarUrl,
          }
        : null,
    };
  });
  invitationsCache = { snapshots, invitations };
  return invitations;
}

export function selectShowFirstUseCard(state: AppState): boolean {
  return selectHomeMode(state) === "first-use"
    && selectHomeInvitations(state).length === 0
    && selectHomeRooms(state).length === 0;
}
