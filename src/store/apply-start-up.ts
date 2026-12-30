import type { ConversationsState } from "@/conversations/application/conversations-slice";
import { conversationState, type ConversationState } from "@/conversations/domain/conversation-state";
import type { ExpensesState } from "@/expenses/application/expenses-slice";
import { type GroupsState, isOlderThanHeld, openedSnapshot } from "@/groups/application/groups-slice";
import type { GroupSnapshot } from "@/groups/domain/group";
import { computeGroupOrder, type OpenedLedgerBootstrap } from "@/groups/domain/group-snapshot";
import type { PeopleState } from "@/people/application/people-slice";
import type { RoomsState } from "@/rooms/application/rooms-slice";
import type { SettlementsState } from "@/settlements/application/settlements-slice";

type StartUpData = PeopleState & GroupsState & ExpensesState & RoomsState & ConversationsState & SettlementsState;

/**
 * Groups the caller knew when the request left decide what absence means: one
 * created since is newer than the response and stays, one removed since is not
 * resurrected, and any other is dropped.
 */
function groupsAfterStartUp(
  state: GroupsState,
  response: OpenedLedgerBootstrap,
  atRequestStart: ReadonlySet<string> | null,
): Record<string, GroupSnapshot> {
  const groups: Record<string, GroupSnapshot> = {};
  for (const meta of response.groups) {
    const id = meta.group.id;
    const current = state.groups[id];
    if (atRequestStart?.has(id) && current === undefined) continue;
    groups[id] =
      current !== undefined && isOlderThanHeld(state, meta.group)
        ? current
        : openedSnapshot(state, meta, response.me.id);
  }
  if (atRequestStart === null) return groups;
  for (const [id, snapshot] of Object.entries(state.groups)) {
    if (!atRequestStart.has(id)) groups[id] ??= snapshot;
  }
  return groups;
}

function conversationsAfterStartUp(
  state: StartUpData,
  response: OpenedLedgerBootstrap,
  groups: Record<string, GroupSnapshot>,
): Record<string, ConversationState> {
  const conversations = keptGroups(state.conversations, groups);
  for (const { group } of response.groups) {
    if (groups[group.id] === undefined || isOlderThanHeld(state, group)) continue;
    conversations[group.id] = state.conversations[group.id] ?? conversationState();
  }
  return conversations;
}

function keptGroups<T>(byGroupId: Record<string, T>, groups: Record<string, GroupSnapshot>): Record<string, T> {
  return Object.fromEntries(Object.entries(byGroupId).filter(([id]) => groups[id] !== undefined));
}

export function applyStartUp(
  state: StartUpData,
  response: OpenedLedgerBootstrap,
  knownGroupIds: readonly string[] | undefined,
): Partial<StartUpData> {
  const groups = groupsAfterStartUp(state, response, knownGroupIds === undefined ? null : new Set(knownGroupIds));
  const dropped = (groupId: string) => state.groups[groupId] !== undefined && groups[groupId] === undefined;
  const expenseDetails = Object.fromEntries(
    Object.entries(state.expenseDetails).filter(([, detail]) => !dropped(detail.expense.groupId)),
  );
  return {
    me: response.me,
    groups,
    groupOrder: computeGroupOrder(groups),
    ledgerRead: keptGroups(state.ledgerRead, groups),
    expenseLists: keptGroups(state.expenseLists, groups),
    expenseDetails,
    conversations: conversationsAfterStartUp(state, response, groups),
    openAssignmentRoomsByGroupId: keptGroups(state.openAssignmentRoomsByGroupId, groups),
    assignmentRoomsByExpenseId: Object.fromEntries(
      Object.entries(state.assignmentRoomsByExpenseId).filter(
        ([id]) => !(id in state.expenseDetails) || id in expenseDetails,
      ),
    ),
    settlementDetails: Object.fromEntries(
      Object.entries(state.settlementDetails).filter(([, settlement]) => !dropped(settlement.groupId)),
    ),
  };
}
