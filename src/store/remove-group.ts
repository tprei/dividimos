import { conversationsWithoutGroup, type ConversationsState } from "@/conversations/application/conversations-slice";
import { type ExpensesState, expensesWithoutGroup } from "@/expenses/application/expenses-slice";
import { type GroupsState, groupsWithout } from "@/groups/application/groups-slice";
import { type RoomsState, roomsWithoutGroup } from "@/rooms/application/rooms-slice";
import { type SettlementsState, settlementsWithoutGroup } from "@/settlements/application/settlements-slice";

type GroupData = GroupsState & ExpensesState & RoomsState & ConversationsState & SettlementsState;

/** Rooms are kept by the expense details that remain, so the expenses go first. */
export function withoutGroup(state: GroupData, groupId: string): Partial<GroupData> {
  if (!(groupId in state.groups)) return {};
  const expenses = expensesWithoutGroup(state, groupId);
  return {
    ...groupsWithout(state, groupId),
    ...expenses,
    ...roomsWithoutGroup(state, groupId, (expenseId) => expenses.expenseDetails[expenseId] !== undefined),
    ...conversationsWithoutGroup(state, groupId),
    ...settlementsWithoutGroup(state, groupId),
  };
}
