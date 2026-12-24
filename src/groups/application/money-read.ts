import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { isGroupDisplayedArchived } from "@/groups/domain/group-policy";
import type { AppState } from "@/store/app-store";

const LEDGER_LOADING: LedgerReadStatus = { kind: "loading" };

export function selectGroup(state: AppState, id: string): GroupSnapshot | null {
  return state.groups[id] ?? null;
}

/** A group without a finished encrypted read is loading, never settled. */
export function selectLedgerRead(state: AppState, groupId: string): LedgerReadStatus {
  return state.ledgerRead[groupId] ?? LEDGER_LOADING;
}

export type MoneyRead = "ready" | "loading" | "locked" | "error";

export function selectMoneyRead(state: AppState, groupId: string): MoneyRead {
  const { kind } = selectLedgerRead(state, groupId);
  return kind === "stale" ? "loading" : kind;
}

export function selectMoneyPending(state: AppState, groupId: string): boolean {
  const read = selectLedgerRead(state, groupId);
  return read.kind === "ready" && read.pending === true;
}

/** Archived only on confirmed money: an optimistic zero is not a settled group. */
export function selectGroupDisplayedArchived(state: AppState, snapshot: GroupSnapshot): boolean {
  const meId = state.me?.id;
  if (meId === undefined) return false;
  const member = snapshot.members.find((item) => item.userId === meId);
  return (
    member?.status === "accepted" &&
    isGroupDisplayedArchived(snapshot, meId) &&
    selectMoneyRead(state, snapshot.group.id) === "ready" &&
    !selectMoneyPending(state, snapshot.group.id)
  );
}

interface DisplayedArchivedGroupIdsCache {
  groups: AppState["groups"];
  ledgerRead: AppState["ledgerRead"];
  meId: string | null;
  ids: ReadonlySet<string>;
}

let displayedArchivedGroupIdsCache: DisplayedArchivedGroupIdsCache | null = null;

export function selectDisplayedArchivedGroupIds(state: AppState): ReadonlySet<string> {
  const meId = state.me?.id ?? null;
  const cache = displayedArchivedGroupIdsCache;
  if (
    cache !== null &&
    cache.groups === state.groups &&
    cache.ledgerRead === state.ledgerRead &&
    cache.meId === meId
  ) {
    return cache.ids;
  }
  const next = new Set<string>();
  for (const snapshot of Object.values(state.groups)) {
    if (selectGroupDisplayedArchived(state, snapshot)) next.add(snapshot.group.id);
  }
  const ids =
    cache !== null && cache.ids.size === next.size && [...next].every((id) => cache.ids.has(id))
      ? cache.ids
      : next;
  displayedArchivedGroupIdsCache = { groups: state.groups, ledgerRead: state.ledgerRead, meId, ids };
  return ids;
}

const MONEY_READ_RANK: Record<MoneyRead, number> = { ready: 0, locked: 1, error: 2, loading: 3 };

/** Ready only when every accepted group not displayed as archived is; otherwise loading, then error, then locked. */
export function selectAggregateMoneyRead(state: AppState): MoneyRead {
  const meId = state.me?.id;
  if (meId === undefined) return "loading";
  let aggregate: MoneyRead = "ready";
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (snapshot === undefined || selectGroupDisplayedArchived(state, snapshot)) continue;
    if (!snapshot.members.some((member) => member.userId === meId && member.status === "accepted")) continue;
    const read = selectMoneyRead(state, groupId);
    if (MONEY_READ_RANK[read] > MONEY_READ_RANK[aggregate]) aggregate = read;
  }
  return aggregate;
}

/** A group whose balances can hold money between the viewer and this person: both in it, or the person left it. */
function carriesMoneyWith(snapshot: GroupSnapshot, meId: string | undefined, userId: string): boolean {
  if (!snapshot.members.some((member) => member.userId === meId && member.status === "accepted")) return false;
  return (
    snapshot.members.some((member) => member.userId === userId && member.status === "accepted")
    || snapshot.formerMembers.some((former) => former.id === userId)
  );
}

export function personMoneyGroupIds(state: AppState, userId: string): string[] {
  const meId = state.me?.id;
  return state.groupOrder.filter((groupId) => {
    const snapshot = state.groups[groupId];
    return snapshot !== undefined && carriesMoneyWith(snapshot, meId, userId);
  });
}

/** Ready only when every group that can carry money with this person is, archived ones included; same precedence as the aggregate. */
export function selectPersonMoneyRead(state: AppState, userId: string): MoneyRead {
  const meId = state.me?.id;
  if (meId === undefined) return "loading";
  let aggregate: MoneyRead = "ready";
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (snapshot === undefined || !carriesMoneyWith(snapshot, meId, userId)) continue;
    const read = selectMoneyRead(state, groupId);
    if (MONEY_READ_RANK[read] > MONEY_READ_RANK[aggregate]) aggregate = read;
  }
  return aggregate;
}
