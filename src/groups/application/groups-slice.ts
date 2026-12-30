import type { GroupSnapshot } from "@/groups/domain/group";
import {
  computeGroupOrder,
  EMPTY_GROUP_MONEY,
  groupSnapshotOf,
  mergeChatPreview,
  type OpenedGroupMetadata,
} from "@/groups/domain/group-snapshot";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { SharedSpending } from "@/ledger/domain/spending";

export interface GroupsState {
  groups: Record<string, GroupSnapshot>;
  groupOrder: string[];
  /**
   * Encrypted ledger readiness per group id. Runtime only, cleared by reset():
   * a fold is rebuilt from the fact cache, never trusted from this store.
   */
  ledgerRead: Record<string, LedgerReadStatus>;
  /**
   * Per-person shared-spending summaries, keyed by the other user's id.
   * Runtime only: never persisted, cleared by reset().
   */
  sharedSpending: Record<string, SharedSpending>;
}

export const initialGroups: GroupsState = {
  groups: {},
  groupOrder: [],
  ledgerRead: {},
  sharedSpending: {},
};

/** Metadata never carries money: a known group keeps its balances and lists, and a new one starts without any. */
export function openedSnapshot(
  state: Pick<GroupsState, "groups" | "ledgerRead">,
  meta: OpenedGroupMetadata,
  viewerId: string | null,
): GroupSnapshot {
  const current = state.groups[meta.group.id];
  return groupSnapshotOf({
    meta: { ...meta, lastMessage: mergeChatPreview(current?.lastMessage, meta.lastMessage) },
    money: current === undefined ? EMPTY_GROUP_MONEY : { ...current, spending: current.overview?.spending ?? null },
    viewerId,
    moneyConfirmed: state.ledgerRead[meta.group.id]?.kind === "ready",
  });
}

export function isOlderThanHeld(
  state: Pick<GroupsState, "groups">,
  group: { id: string; ledgerVersion: number },
): boolean {
  const current = state.groups[group.id];
  return current !== undefined && group.ledgerVersion < current.group.ledgerVersion;
}

export function withLedgerMetadata(
  state: GroupsState,
  metas: OpenedGroupMetadata[],
  viewerId: string | null,
): Partial<GroupsState> {
  const groups = { ...state.groups };
  for (const meta of metas) {
    const known = { groups, ledgerRead: state.ledgerRead };
    if (isOlderThanHeld(known, meta.group)) continue;
    groups[meta.group.id] = openedSnapshot(known, meta, viewerId);
  }
  return { groups, groupOrder: computeGroupOrder(groups) };
}

export function withArchivedAt(state: GroupsState, groupId: string, archivedAt: string | null): Partial<GroupsState> {
  const current = state.groups[groupId];
  if (current === undefined || current.archivedAt === archivedAt) return {};
  return { groups: { ...state.groups, [groupId]: { ...current, archivedAt } } };
}

export function groupsWithout(
  state: GroupsState,
  groupId: string,
): Pick<GroupsState, "groups" | "groupOrder" | "ledgerRead"> {
  const groups = { ...state.groups };
  delete groups[groupId];
  const ledgerRead = { ...state.ledgerRead };
  delete ledgerRead[groupId];
  return { groups, groupOrder: computeGroupOrder(groups), ledgerRead };
}
