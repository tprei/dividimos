import { transfersFromBalances, transfersInvolving } from "@/lib/ledger/transfers";
import { conversationRow, type ConversationRowData } from "@/lib/conversations";
import { isGroupDisplayedArchived } from "@/lib/group-lifecycle";
import type { BalanceRow, ExpenseDetail, ExpenseSummary, GroupEvent, GroupSnapshot, LedgerReadStatus, Me, Transfer, UserProfile } from "@/types/ledger";
import type { ExpenseListState } from "./app-store";
import type { LedgerErrorCode } from "@/lib/sync/errors";
import type { ResourceReadState } from "./app-store";
import type { AppState, ConversationState, MyDebts } from "./app-store";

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

/**
 * List reads move health without the detail, so a detail is trusted only when health names the same
 * recorded version.
 */
export function selectRecordedExpenseDetail(
  state: Pick<AppState, "expenseDetails" | "expenseHealth">,
  expenseId: string,
): ExpenseDetail | null {
  const detail = state.expenseDetails[expenseId];
  const health = state.expenseHealth[expenseId];
  return detail && health && health.lastRecordedVersionNo === detail.expense.lastRecordedVersionNo
    ? detail
    : null;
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

interface TransfersCacheEntry {
  ledgerVersion: number;
  balances: BalanceRow[];
  transfers: Transfer[];
}

const transfersCache = new Map<string, TransfersCacheEntry>();

export function selectTransfers(state: AppState, groupId: string): Transfer[] {
  const snapshot = state.groups[groupId];
  if (!snapshot) return [];
  const cached = transfersCache.get(groupId);
  if (
    cached &&
    cached.ledgerVersion === snapshot.group.ledgerVersion &&
    cached.balances === snapshot.balances
  ) {
    return cached.transfers;
  }
  const transfers = transfersFromBalances(snapshot.balances);
  transfersCache.set(groupId, {
    ledgerVersion: snapshot.group.ledgerVersion,
    balances: snapshot.balances,
    transfers,
  });
  return transfers;
}

/**
 * Amount of the minimized `fromId → toId` edge, or 0 when a reroute dissolved
 * that pair. Reads through the cached `selectTransfers` so unrelated store
 * updates don't recompute the graph; the still-payable cap is
 * `selectOutstandingCents` in lib/ledger/debt-rows.
 */
export function selectPairEdgeCents(
  state: AppState,
  groupId: string,
  fromId: string,
  toId: string,
): number {
  for (const transfer of selectTransfers(state, groupId)) {
    if (transfer.fromId === fromId && transfer.toId === toId) return transfer.amountCents;
  }
  return 0;
}

/**
 * No receipt unless the money read is ready and the guest is still on the
 * expense: a stale or former guest must not be offered a settlement.
 */
export function selectGuestReceiptCents(
  state: AppState,
  groupId: string,
  guestId: string,
  creditorId: string,
): number {
  if (selectMoneyRead(state, groupId) !== "ready") return 0;
  if (!selectGroup(state, groupId)?.guests.some((guest) => guest.id === guestId)) return 0;
  return selectPairEdgeCents(state, groupId, guestId, creditorId);
}

interface DebtsCache {
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
  meId: string | null;
  debts: MyDebts[];
}

let debtsCache: DebtsCache | null = null;

export function selectMyDebts(state: AppState): MyDebts[] {
  const meId = state.me?.id ?? null;
  if (
    debtsCache &&
    debtsCache.groups === state.groups &&
    debtsCache.ledgerRead === state.ledgerRead &&
    debtsCache.meId === meId
  ) {
    return debtsCache.debts;
  }
  const debts: MyDebts[] = [];
  if (meId !== null) {
    for (const groupId of state.groupOrder) {
      const snapshot = state.groups[groupId];
      if (!snapshot || selectMoneyRead(state, groupId) !== "ready") continue;
      const { owes, owed } = transfersInvolving(selectTransfers(state, groupId), meId);
      if (owes.length === 0 && owed.length === 0) continue;
      debts.push({ groupId, owes, owed });
    }
  }
  debtsCache = { groups: state.groups, ledgerRead: state.ledgerRead, meId, debts };
  return debts;
}

export function selectUnreadTotal(state: AppState): number {
  const meId = state.me?.id ?? null;
  let total = 0;
  for (const snapshot of Object.values(state.groups)) {
    if (selectGroupDisplayedArchived(state, snapshot)) continue;
    if (meId !== null) {
      const member = snapshot.members.find((m) => m.userId === meId);
      if (member?.status === "invited") continue;
    }
    total += snapshot.unreadCount;
  }
  return total;
}

const SESSION_ENDING_ERRORS: Partial<Record<LedgerErrorCode, true>> = {
  unauthenticated: true,
  account_deleted: true,
};

/**
 * Whether a notification tap may navigate now. The persisted bootstrap of this
 * account is not enough until this session's read settles, since an expired
 * session must send the tap through /auth; a refresh that failed for any other
 * reason leaves this account's data on screen, so the tap opens.
 */
export function selectNotificationTapsOpen(state: AppState): boolean {
  if (state.me === null || state.lastBootstrappedAccountId !== state.me.id) return false;
  if (state.bootstrapStatus === "ready") return true;
  return (
    state.bootstrapStatus === "error" &&
    state.bootstrapErrorCode !== null &&
    SESSION_ENDING_ERRORS[state.bootstrapErrorCode] !== true
  );
}

export function selectExpenseList(state: AppState, groupId: string) {
  const list = state.expenseLists[groupId];
  const summaries = [];
  if (list) {
    for (const id of list.ids) {
      const summary = state.expenses[id];
      if (summary) summaries.push(summary);
    }
  }
  return summaries;
}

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
      const member = snapshot.members.find((m) => m.userId === meId);
      if (member?.status !== "invited") continue;
      snapshots.push(snapshot);
    }
  }
  pendingInvitationsCache = { groups: state.groups, meId, snapshots };
  return snapshots;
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
    const member = snapshot.members.find((item) => item.userId === meId);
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

export function findDmGroup(
  state: AppState,
  meId: string,
  counterpartyId: string,
): GroupSnapshot | null {
  // An active pair outranks the declined copy; the closed one is reached
  // through its ?groupId link.
  let declined: GroupSnapshot | null = null;
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (!snapshot || snapshot.group.kind !== "dm") continue;
    const { dmUserA, dmUserB } = snapshot.group;
    if (
      (dmUserA === meId && dmUserB === counterpartyId) ||
      (dmUserA === counterpartyId && dmUserB === meId)
    ) {
      if (snapshot.dmState !== "declined") return snapshot;
      if (declined === null) declined = snapshot;
    }
  }
  return declined;
}

/**
 * What the caller's own membership in a DM is, as far as authoritative data
 * shows. Missing or malformed membership is never "accepted": the compose and
 * payment actions depend on this, so an unreadable group must fail closed.
 */
export type DmMembershipView =
  | { status: "loading" }
  | { status: "error"; code: LedgerErrorCode }
  | { status: "absent" }
  | { status: "invited"; invitedBy: string | null }
  | { status: "accepted" };

export function selectDmMembership(
  snapshot: GroupSnapshot | undefined,
  meId: string,
  read: ResourceReadState,
): DmMembershipView {
  if (snapshot === undefined) {
    if (read.status === "error") return { status: "error", code: read.code };
    // Only a completed read can prove the group is genuinely gone.
    return read.status === "ready" ? { status: "absent" } : { status: "loading" };
  }

  const mine = snapshot.members.find((member) => member.userId === meId);
  if (mine === undefined) return { status: "absent" };
  if (mine.status === "accepted") return { status: "accepted" };
  if (mine.status === "invited") {
    return { status: "invited", invitedBy: mine.invitedBy };
  }
  // An unrecognised status is malformed data, not consent.
  return { status: "absent" };
}

export function hasLoadedHistory(conversation: ConversationState | undefined): boolean {
  if (conversation === undefined) return false;
  return (
    conversation.reconcile.status === "ready" ||
    conversation.messagesComplete ||
    conversation.messageCursor !== null
  );
}

export function isHistoryPending(
  conversation: ConversationState | undefined,
  read: ResourceReadState,
): boolean {
  if (read.status === "error" || conversation?.reconcile.status === "error" || hasLoadedHistory(conversation)) {
    return false;
  }
  return read.status !== "ready" || conversation?.reconcile.status === "loading";
}

/**
 * One history row of the bills screen, named the way the home screen names
 * groups: a DM is labelled with the counterparty, never with its internal name.
 */
export interface MyExpenseRow {
  id: string;
  title: string;
  merchantName: string | null;
  occurredOn: string;
  totalCents: number;
  deleted: boolean;
  groupName: string;
}

interface MyExpenseRowEntry {
  summary: ExpenseSummary;
  snapshot: GroupSnapshot | undefined;
  row: MyExpenseRow;
}

interface MyExpenseRowsCache {
  list: ExpenseListState;
  meId: string | null;
  entries: Map<string, MyExpenseRowEntry>;
  rows: MyExpenseRow[];
}

let myExpenseRowsCache: MyExpenseRowsCache | null = null;

/**
 * Rows for the bills screen in the server's order. Cached per row: a store
 * write that touches no listed expense and none of their groups — another
 * group's refresh, an activity merge, a read transition — keeps the previous
 * array identity so the screen does not re-render.
 */
export function selectMyExpenseRows(state: AppState): MyExpenseRow[] {
  const meId = state.me?.id ?? null;
  const cache = myExpenseRowsCache;
  if (cache !== null && cache.list === state.myExpenses && cache.meId === meId) {
    let unchanged = true;
    for (const entry of cache.entries.values()) {
      if (
        state.expenses[entry.summary.id] !== entry.summary ||
        state.groups[entry.summary.groupId] !== entry.snapshot
      ) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return cache.rows;
  }
  const entries = new Map<string, MyExpenseRowEntry>();
  const rows: MyExpenseRow[] = [];
  if (meId !== null) {
    for (const id of state.myExpenses.ids) {
      const summary = state.expenses[id];
      if (summary === undefined) continue;
      const snapshot = state.groups[summary.groupId];
      const reusable =
        cache !== null && cache.meId === meId ? cache.entries.get(id) : undefined;
      const entry =
        reusable && reusable.summary === summary && reusable.snapshot === snapshot
          ? reusable
          : {
              summary,
              snapshot,
              row: {
                id: summary.id,
                title: summary.title,
                merchantName: summary.merchantName,
                occurredOn: summary.occurredOn,
                totalCents: summary.totalCents,
                deleted: summary.status === "deleted",
                groupName: groupNameOf(snapshot, meId),
              },
            };
      entries.set(id, entry);
      rows.push(entry.row);
    }
  }
  const stable =
    cache !== null &&
    cache.meId === meId &&
    cache.rows.length === rows.length &&
    cache.rows.every((row, index) => row === rows[index]);
  myExpenseRowsCache = { list: state.myExpenses, meId, entries, rows: stable ? cache.rows : rows };
  return myExpenseRowsCache.rows;
}

interface ConversationRowEntry {
  snapshot: GroupSnapshot;
  moneyReady: boolean;
  row: ConversationRowData | null;
}

export interface ConversationListSections {
  active: ConversationRowData[];
  archived: ConversationRowData[];
  archivedUnreadCount: number;
}

const EMPTY_CONVERSATION_SECTIONS: ConversationListSections = {
  active: [],
  archived: [],
  archivedUnreadCount: 0,
};

interface ConversationSectionsCache {
  meId: string | null;
  groupOrder: string[];
  ledgerRead: Record<string, LedgerReadStatus>;
  entries: Map<string, ConversationRowEntry>;
  sections: ConversationListSections;
}

let conversationSectionsCache: ConversationSectionsCache | null = null;

/**
 * Conversation rows split by the group's archive state, in group order. Rows
 * are cached per group snapshot and money readiness, so a refresh of one
 * conversation rebuilds only that row and a write that touches neither keeps
 * the whole section identities.
 */
export function selectConversationListSections(
  state: AppState,
): ConversationListSections {
  const meId = state.me?.id ?? null;
  if (meId === null) return EMPTY_CONVERSATION_SECTIONS;
  const cache = conversationSectionsCache;
  if (
    cache !== null &&
    cache.meId === meId &&
    cache.ledgerRead === state.ledgerRead &&
    cache.groupOrder.length === state.groupOrder.length &&
    cache.groupOrder.every((groupId, index) => {
      if (groupId !== state.groupOrder[index]) return false;
      const entry = cache.entries.get(groupId);
      return entry !== undefined && entry.snapshot === state.groups[groupId];
    })
  ) {
    return cache.sections;
  }
  const entries = new Map<string, ConversationRowEntry>();
  const active: ConversationRowData[] = [];
  const archived: ConversationRowData[] = [];
  let archivedUnreadCount = 0;
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (snapshot === undefined) continue;
    const reusable =
      cache !== null && cache.meId === meId ? cache.entries.get(groupId) : undefined;
    const moneyReady = selectMoneyRead(state, groupId) === "ready";
    const entry =
      reusable && reusable.snapshot === snapshot && reusable.moneyReady === moneyReady
        ? reusable
        : { snapshot, moneyReady, row: conversationRow(snapshot, meId, moneyReady) };
    entries.set(groupId, entry);
    if (entry.row === null) continue;
    if (selectGroupDisplayedArchived(state, snapshot)) {
      archived.push(entry.row);
      if (entry.row.unreadCount > 0) archivedUnreadCount += 1;
    } else {
      active.push(entry.row);
    }
  }
  const activeStable =
    cache !== null &&
    cache.sections.active.length === active.length &&
    cache.sections.active.every((row, index) => row === active[index]);
  const archivedStable =
    cache !== null &&
    cache.sections.archived.length === archived.length &&
    cache.sections.archived.every((row, index) => row === archived[index]);
  const sections: ConversationListSections = {
    active: activeStable ? cache.sections.active : active,
    archived: archivedStable ? cache.sections.archived : archived,
    archivedUnreadCount,
  };
  conversationSectionsCache = {
    meId,
    groupOrder: state.groupOrder,
    ledgerRead: state.ledgerRead,
    entries,
    sections,
  };
  return conversationSectionsCache.sections;
}

interface RecentBillsCache {
  list: ExpenseListState;
  expenses: Record<string, ExpenseSummary>;
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
  me: Me | null;
  bills: RecentBillItem[];
}

/**
 * Display date for a bill row: yyyy-mm-dd as dd/mm/yyyy, returned as-is when
 * the string is not a calendar date.
 */
export function formatOccurredOn(occurredOn: string): string {
  const [year, month, day] = occurredOn.split("-");
  if (!year || !month || !day) return occurredOn;
  return `${day}/${month}/${year}`;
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

export interface RecentBillItem {
  id: string;
  title: string;
  totalCents: number;
  occurredOn: string;
  groupName: string;
}

export function selectRecentBills(
  state: AppState,
  limit = 3,
): RecentBillItem[] {
  const me = state.me;
  if (!me) return [];
  const result: RecentBillItem[] = [];
  for (const id of state.myExpenses.ids) {
    if (result.length >= limit) break;
    const exp = state.expenses[id];
    if (!exp || exp.status === "deleted") continue;
    const snapshot = state.groups[exp.groupId];
    if (snapshot !== undefined && selectGroupDisplayedArchived(state, snapshot)) continue;
    result.push({
      id: exp.id,
      title: exp.title,
      totalCents: exp.totalCents,
      occurredOn: formatOccurredOn(exp.occurredOn),
      groupName: groupNameOf(snapshot, me.id),
    });
  }
  return result;
}

let recentBillsCache: RecentBillsCache | null = null;

/**
 * The home screen's "Contas recentes" section. Cached on the identities it
 * reads, so unrelated writes (activity, reads, conversation merges) keep the
 * previous array and the home screen does not re-render.
 */
export function selectHomeRecentBills(state: AppState): RecentBillItem[] {
  const cache = recentBillsCache;
  if (
    cache !== null &&
    cache.list === state.myExpenses &&
    cache.expenses === state.expenses &&
    cache.groups === state.groups &&
    cache.ledgerRead === state.ledgerRead &&
    cache.me === state.me
  ) {
    return cache.bills;
  }
  const bills = selectRecentBills(state, 3);
  recentBillsCache = {
    list: state.myExpenses,
    expenses: state.expenses,
    groups: state.groups,
    ledgerRead: state.ledgerRead,
    me: state.me,
    bills,
  };
  return bills;
}

interface ActivityEventsCache {
  items: GroupEvent[];
  hidden: ReadonlySet<string>;
  visible: GroupEvent[];
}

let activityEventsCache: ActivityEventsCache | null = null;

export function selectVisibleActivityEvents(state: AppState): GroupEvent[] {
  const cache = activityEventsCache;
  const hidden = selectDisplayedArchivedGroupIds(state);
  if (
    cache !== null &&
    cache.items === state.activity.items &&
    cache.hidden === hidden
  ) {
    return cache.visible;
  }
  const visible = state.activity.items.filter((event) => !hidden.has(event.groupId));
  activityEventsCache = { items: state.activity.items, hidden, visible };
  return visible;
}
