import { selectDebtRows } from "@/groups/domain/debts";
import {
  selectHomeRecentBills as selectHistoryBills,
  type RecentExpenseItem,
} from "@/expenses/application/expense-rows";
import { groupNameOf, selectInvitations } from "@/groups/application/group-lists";
import { selectGroupDisplayedArchived } from "@/groups/application/money-read";
import type { AppState } from "@/store/app-store";
import type { HomeRoomCardItem, OpenRoom } from "@/rooms/domain/room";
import { displayNames } from "@/people/domain/display-name";
import { memberOf } from "@/groups/domain/membership";
import { rememberLast } from "@/shared/kernel/remember-last";

export type HomeMode = "first-use" | "outstanding" | "settled";

export const selectHomeRecentBills = rememberLast(
  (state: AppState) => [state.groups, state.ledgerRead, state.expenses, state.myExpenses, state.me],
  (state): RecentExpenseItem[] => {
    const rows: RecentExpenseItem[] = [];
    const seen = new Set<string>();
    if (state.me) {
      const recent = Object.values(state.groups).flatMap((group) =>
        selectGroupDisplayedArchived(state, group) ? [] : group.recentExpenses.map((expense) => ({ expense, group })),
      );
      recent.sort((a, b) => b.expense.createdAt.localeCompare(a.expense.createdAt));
      for (const { expense, group } of recent) {
        if (rows.length === 3) break;
        if (expense.status === "deleted" || seen.has(expense.id)) continue;
        seen.add(expense.id);
        rows.push({
          id: expense.id,
          title: expense.title,
          totalCents: expense.totalCents,
          occurredOn: expense.occurredOn,
          groupName: groupNameOf(group, state.me.id),
          myShareCents: expense.myShareCents,
          myPaidCents: expense.myPaidCents,
        });
      }
    }
    if (rows.length < 3) {
      for (const bill of selectHistoryBills(state)) {
        if (rows.length === 3) break;
        if (!seen.has(bill.id)) rows.push(bill);
      }
    }
    return rows;
  },
);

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
      const member = memberOf(snapshot.members, meId);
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
  room: OpenRoom;
  placeLabel: string;
}

export const selectOpenRoomsFromOthers = rememberLast(
  (state: AppState) => [
    state.groups,
    state.ledgerRead,
    state.openAssignmentRoomsByGroupId,
    state.me,
    state.blockedUsers,
  ],
  (state): OpenRoomCardItem[] => {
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
      items.sort((a, b) => b.room.createdAt.localeCompare(a.room.createdAt) || b.room.id.localeCompare(a.room.id));
    }
    return items;
  },
);

export const selectHomeRooms = rememberLast(
  (state: AppState) => [selectOpenRoomsFromOthers(state), state.hostedAssignmentRooms, state.groups, state.me],
  (state): HomeRoomCardItem[] => {
    const openRooms = selectOpenRoomsFromOthers(state);
    const items: HomeRoomCardItem[] = [];
    if (state.me) {
      const hostNames = displayNames(
        openRooms.map(({ room }) => room.host),
        { style: "short" },
      );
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
      items.sort((a, b) => b.room.createdAt.localeCompare(a.room.createdAt) || b.room.id.localeCompare(a.room.id));
    }
    return items;
  },
);

export function selectShowFirstUseCard(state: AppState): boolean {
  return (
    selectHomeMode(state) === "first-use" &&
    selectInvitations(state).length === 0 &&
    selectHomeRooms(state).length === 0
  );
}
