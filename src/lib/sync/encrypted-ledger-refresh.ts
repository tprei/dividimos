import { decodeLedgerConversation, decodeLedgerEvents } from "@/lib/ledger/decode";
import type { ExpenseContext } from "@/lib/ledger/decode-assignment-room";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import {
  expenseDetailOf, expenseHealthOf, expenseSummariesOf, settlementsOf, sharedSpendingBetween, type ContentVersions,
} from "@/lib/ledger/facts/projection";
import type { ContentV1 } from "@/lib/ledger/facts/types";
import {
  conversationReadKey, expensePageReadKey, expenseReadKey, groupReadKey, MY_EXPENSES_READ_KEY, settlementReadKey,
  sharedSpendingReadKey, type AppState, useAppStore,
} from "@/stores/app-store";
import { metadataOfSnapshot } from "@/stores/app-store-merge";
import type {
  Conversation, ExpensePage, ExpenseReadHealth, ExpenseSummary, GroupEvent, GroupLedgerMetadata, GroupMember,
  GroupSnapshot, LedgerEvent, LedgerReadStatus, PageCursor, Settlement, SharedSpending,
} from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync, sessionUserId } from "./keys";
import { deleteGroupLedger, loadContents, loadGroupLedger, type CachedGroupLedger } from "./ledger-cache";
import { optimisticContents, optimisticLedgerState } from "./ledger-optimistic";
import { ledgerProfiles, projectGroup, RECENT_EXPENSES, storeEventOf, type GroupProjection } from "./ledger-projection";
import { loadContentVersions, loadExpenseHistory, syncGroupLedger, type ExpenseVersionRef } from "./ledger-read";
import { decodeLedgerExpenseContext, decodeLedgerSettlementGroup } from "./ledger-wire";
import {
  ACTIVITY_READ_KEY, beginRead, coalescedRead, currentReadAttempt, fenceRead, isCurrentRead, trackedRead,
} from "./read-attempt";
import {
  conversationArgs, evictDeniedExpense, evictDeniedSettlement, publishConversation, type ConversationPageCursors,
} from "./read-publish";

const VISIBLE_SYNC_CONCURRENCY = 4;
const EVENT_PAGE_SIZE = 50;
const GROUP_PAGE_SIZE = 30;
const PERSONAL_PAGE_SIZE = 50;

type ReadyStatus = Extract<LedgerReadStatus, { kind: "ready" }>;
type LockedStatus = Extract<LedgerReadStatus, { kind: "locked" }>;

type ReadyView = { state: GroupLedgerState; projection: GroupProjection };

type GroupLedgerRead =
  | { kind: "invited"; meta: GroupLedgerMetadata }
  | { kind: "locked"; meta: GroupLedgerMetadata; status: LockedStatus }
  | { kind: "ready"; meta: GroupLedgerMetadata; status: ReadyStatus; view: ReadyView };

const readyMetadata = new Map<string, { auth: number; meta: GroupLedgerMetadata }>();
const overlayPublishes = new Map<string, number>();

/**
 * Call in the same tick as the drop: a read fetched before the removal must not resurrect the group.
 * Fenced reads never write their own state, so the group's read entries are cleared here.
 */
export function fenceDroppedGroupReads(
  groupIds: readonly string[],
  previous: Pick<AppState, "expenseDetails" | "settlementDetails">,
): void {
  const keys = new Set<string>();
  for (const id of groupIds) {
    keys.add(groupReadKey(id));
    keys.add(conversationReadKey(id));
    keys.add(expensePageReadKey(id));
    readyMetadata.delete(id);
    overlayPublishes.set(id, (overlayPublishes.get(id) ?? 0) + 1);
    for (const { expense } of Object.values(previous.expenseDetails)) {
      if (expense.groupId === id) keys.add(expenseReadKey(expense.id));
    }
    for (const settlement of Object.values(previous.settlementDetails)) {
      if (settlement.groupId === id) keys.add(settlementReadKey(settlement.id));
    }
  }
  for (const key of keys) fenceRead(key);
  useAppStore.setState(({ reads }) => ({
    reads: Object.fromEntries(Object.entries(reads).filter(([key]) => !keys.has(key))),
  }));
}

async function currentViewerId(): Promise<string> {
  // The store has no viewer on a fresh /join; the session's account is the one the read is for.
  return useAppStore.getState().me?.id ?? sessionUserId();
}

function acceptedIn(members: readonly GroupMember[] | undefined, viewerId: string): boolean {
  return members?.some((member) => member.userId === viewerId && member.status === "accepted") ?? false;
}

function acceptedGroupIds(viewerId: string): string[] {
  const { groups, groupOrder } = useAppStore.getState();
  return groupOrder.filter((groupId) => acceptedIn(groups[groupId]?.members, viewerId));
}

async function ledgerStatus(groupId: string, ledger: CachedGroupLedger): Promise<ReadyStatus | LockedStatus> {
  if (ledger.blockedAtSeq !== null) return { kind: "locked", blockedAtSeq: ledger.blockedAtSeq };
  try {
    await currentEpochKey(groupId);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "group_locked") return { kind: "locked", blockedAtSeq: null };
    throw error;
  }
  return { kind: "ready", lastSeq: ledger.lastSeq };
}

async function contentsFor(
  groupId: string,
  refs: readonly ExpenseVersionRef[],
): Promise<Map<string, Map<number, ContentV1>>> {
  const auth = getAuthGeneration();
  const contents = await loadContents(refs.map(({ expenseId }) => expenseId));
  const missing = refs.filter(({ expenseId, versionNo }) => contents.get(expenseId)?.has(versionNo) !== true);
  if (missing.length === 0) return contents;
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  for (const row of await loadContentVersions(groupId, missing)) {
    const versions = contents.get(row.expenseId) ?? new Map<number, ContentV1>();
    versions.set(row.versionNo, row.content);
    contents.set(row.expenseId, versions);
  }
  return contents;
}

async function readGroupLedger(groupId: string): Promise<GroupLedgerRead> {
  const viewerId = await currentViewerId();
  const metadataRead = rpc("get_group_ledger_metadata", { p_group_id: groupId }, decodeGroupLedgerMetadata);
  const ledgerRead = acceptedIn(useAppStore.getState().groups[groupId]?.members, viewerId)
    ? syncGroupLedger(groupId)
    : null;
  ledgerRead?.catch(() => undefined);
  const meta = await metadataRead;
  if (!acceptedIn(meta.members, viewerId)) return { kind: "invited", meta };
  const ledger = await (ledgerRead ?? syncGroupLedger(groupId));
  const status = await ledgerStatus(groupId, ledger);
  if (status.kind === "locked") return { kind: "locked", meta, status };
  return { kind: "ready", meta, status, view: await readyView({ groupId, meta, ledger, viewerId }) };
}

/** The confirmed fold with this device's pending facts on top, and the newest heads' content opened. */
async function readyView(input: {
  groupId: string;
  meta: GroupLedgerMetadata;
  ledger: CachedGroupLedger;
  viewerId: string;
}): Promise<ReadyView> {
  const { groupId, meta, ledger, viewerId } = input;
  const state = optimisticLedgerState(ledger.state);
  const pending = optimisticContents(ledger.state);
  const heads = expenseSummariesOf({ state, contents: new Map(), viewerId })
    .slice(0, RECENT_EXPENSES)
    .flatMap(({ id, versionNo }) => (pending.get(id)?.has(versionNo) ? [] : [{ expenseId: id, versionNo }]));
  const contents = await contentsFor(groupId, heads);
  for (const [expenseId, versions] of pending) {
    contents.set(expenseId, new Map([...contents.get(expenseId) ?? [], ...versions]));
  }
  return { state, projection: projectGroup({ meta, ledger: { ...ledger, state }, contents, viewerId }) };
}

/**
 * A row the group showed that the newly published fold does not hold was an
 * optimistic create the server refused. A row another read listed from a
 * newer fold is never among them: that read published a later seq, which
 * this older fold could not replace.
 */
function dropRefusedCreates(input: { groupId: string; shown: readonly ExpenseSummary[]; state: GroupLedgerState }): void {
  const { groupId, shown, state } = input;
  const gone = new Set(shown.flatMap(({ id }) => (state.expenses.has(id) ? [] : [id])));
  if (gone.size === 0) return;
  useAppStore.getState().patch((store) => {
    const list = store.expenseLists[groupId];
    return {
      expenses: Object.fromEntries(Object.entries(store.expenses).filter(([id]) => !gone.has(id))),
      expenseHealth: Object.fromEntries(Object.entries(store.expenseHealth).filter(([id]) => !gone.has(id))),
      expenseLists: list === undefined
        ? store.expenseLists
        : { ...store.expenseLists, [groupId]: { ...list, ids: list.ids.filter((id) => !gone.has(id)) } },
    };
  });
}

function publishReady(view: ReadyView, status: ReadyStatus): void {
  const { snapshot } = view.projection;
  const groupId = snapshot.group.id;
  const shown = useAppStore.getState().groups[groupId]?.recentExpenses ?? [];
  useAppStore.getState().applyLedgerProjection({ ...view.projection, status });
  if (useAppStore.getState().groups[groupId] === snapshot) dropRefusedCreates({ groupId, shown, state: view.state });
}

function publishStatus(groupId: string, status: LedgerReadStatus): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (snapshot !== undefined) useAppStore.getState().applyLedgerProjection({ snapshot, status, health: {} });
}

function publishGroupLedger(read: GroupLedgerRead): void {
  if (read.kind === "ready") {
    readyMetadata.set(read.meta.group.id, { auth: getAuthGeneration(), meta: read.meta });
    publishReady(read.view, read.status);
    return;
  }
  useAppStore.getState().applyLedgerMetadata([read.meta]);
  if (read.kind === "locked") publishStatus(read.meta.group.id, read.status);
}

function refreshStaleLedgerDetails(input: {
  groupId: string;
  state: GroupLedgerState;
  previousHealth: Readonly<Record<string, ExpenseReadHealth>>;
}): void {
  const { groupId, state, previousHealth } = input;
  const { expenseDetails, settlementDetails } = useAppStore.getState();
  for (const [id, detail] of Object.entries(expenseDetails)) {
    if (detail.expense.groupId !== groupId) continue;
    const entry = state.expenses.get(id);
    if (
      entry === undefined
      || entry.current?.versionNo !== detail.expense.currentVersionNo
      || entry.current?.lifecycle !== detail.expense.status
      || previousHealth[id]?.lastRecordedVersionNo !== entry.lastVersionNo
      || detail.participants.some(({ guest }) => guest !== null && guest.claimedBy !== (state.guestClaims.get(guest.id) ?? null))
    ) {
      void refreshLedgerExpense(id).catch(() => undefined);
    }
  }
  const settlements = Object.values(settlementDetails).filter((detail) => detail.groupId === groupId);
  if (settlements.length === 0) return;
  const statuses = new Map(settlementsOf(state).map(({ id, status }) => [id, status]));
  for (const { id, status } of settlements) {
    if (statuses.get(id) !== status) void refreshLedgerSettlement(id, groupId).catch(() => undefined);
  }
}

async function readLedgerProjection(groupId: string): Promise<void> {
  const key = groupReadKey(groupId);
  const attempt = beginRead(key);
  const previousEventId = useAppStore.getState().groups[groupId]?.lastEventId ?? null;
  let read: GroupLedgerRead | null;
  let previousHealth: Readonly<Record<string, ExpenseReadHealth>> | undefined;
  try {
    read = await trackedRead(key, attempt, () => readGroupLedger(groupId), (value) => {
      // Group summaries can advance recorded health without refreshing an open expense's history.
      if (value.kind === "ready") previousHealth = useAppStore.getState().expenseHealth;
      publishGroupLedger(value);
    });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "not_a_member") {
      useAppStore.getState().removeGroup(groupId);
      readyMetadata.delete(groupId);
      await deleteGroupLedger(groupId);
    } else {
      publishStatus(groupId, { kind: "error", code: error instanceof LedgerError ? error.code : "unknown" });
    }
    throw error;
  }
  if (read === null) return;
  const state = useAppStore.getState();
  if (
    read.kind === "ready"
    && previousHealth !== undefined
    && state.groups[groupId] === read.view.projection.snapshot
    && isCurrentRead(key, attempt)
  ) {
    refreshStaleLedgerDetails({ groupId, state: read.view.state, previousHealth });
  }
  const lastEventId = state.groups[groupId]?.lastEventId ?? null;
  const chatLoaded = (state.conversations[groupId]?.messages.length ?? 0) > 0;
  if (chatLoaded && previousEventId !== null && lastEventId !== null && lastEventId > previousEventId) {
    void loadLedgerConversation(groupId);
  }
}

/**
 * Metadata and an accepted member's ledger, read side by side; invited
 * groups publish metadata only and are never shown as an empty balance.
 */
export function refreshLedgerProjection(groupId: string): Promise<void> {
  return coalescedRead(groupReadKey(groupId), () => readLedgerProjection(groupId));
}

/** What the group shows now, with the archive flag, dm state, and former members its last ready read reported. */
function shownMetadata(shown: GroupSnapshot, read: GroupLedgerMetadata): GroupLedgerMetadata {
  return {
    group: shown.group, dmCounterparty: shown.dmCounterparty, dmState: read.dmState, members: shown.members, lastEventId: shown.lastEventId,
    unreadCount: shown.unreadCount, lastMessage: shown.lastMessage, lastActivityAt: shown.lastActivityAt,
    financialHistorySharedAt: shown.financialHistorySharedAt, archivedAt: read.archivedAt,
    formerMembers: read.formerMembers, avatar: read.avatar,
  };
}

/**
 * Republishes a group this account already read as ready from its cached
 * fold and this device's pending facts, without a request for the ledger;
 * when calls overlap, the latest one publishes.
 */
export async function publishLedgerOverlay(groupId: string, auth: number): Promise<void> {
  if (getAuthGeneration() !== auth) return;
  const ticket = (overlayPublishes.get(groupId) ?? 0) + 1;
  overlayPublishes.set(groupId, ticket);
  const read = readyMetadata.get(groupId);
  const viewerId = useAppStore.getState().me?.id;
  if (read?.auth !== auth || viewerId === undefined) return;
  const ledger = await loadGroupLedger(groupId);
  if (getAuthGeneration() !== auth) return;
  const shown = useAppStore.getState().groups[groupId];
  if (ledger === null || ledger.blockedAtSeq !== null || shown === undefined) return;
  const view = await readyView({ groupId, meta: shownMetadata(shown, read.meta), ledger, viewerId });
  if (overlayPublishes.get(groupId) !== ticket || getAuthGeneration() !== auth) return;
  publishReady(view, { kind: "ready", lastSeq: ledger.lastSeq });
}

/** Every fact up to the end of the stream opened; a blocked fold is neither shown nor built on. */
async function completeLedger(groupId: string): Promise<GroupLedgerState> {
  const auth = getAuthGeneration();
  const ledger = await syncGroupLedger(groupId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  if (ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
  return ledger.state;
}

/** The complete fold a financial action may build on, in a group this device can write to. */
export async function requireReadyLedger(groupId: string): Promise<GroupLedgerState> {
  const state = await completeLedger(groupId);
  await currentEpochKey(groupId);
  return state;
}

async function drainGroups(queue: string[], run: (groupId: string) => Promise<void>): Promise<void> {
  const drain = async (): Promise<void> => {
    for (let groupId = queue.shift(); groupId !== undefined; groupId = queue.shift()) {
      await run(groupId);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISIBLE_SYNC_CONCURRENCY, queue.length) }, drain));
}

async function drainLedgerReads(filter: (groupId: string) => boolean): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined || getAuthGeneration() !== auth) return;
  await drainGroups(acceptedGroupIds(viewerId).filter(filter), async (groupId) => {
    if (getAuthGeneration() !== auth) return;
    // Each failure is already published as that group's read status.
    await refreshLedgerProjection(groupId).catch(() => undefined);
  });
}

/** After the shared key sync, refreshes accepted groups newest first, a few at a time. */
export function syncVisibleLedgers(): Promise<void> {
  return drainLedgerReads(() => true);
}

export function refreshLockedLedgers(): Promise<void> {
  return drainLedgerReads((groupId) => useAppStore.getState().ledgerRead[groupId]?.kind !== "ready");
}

/**
 * Paints each accepted group from its cached confirmed fold before any network read answers. Pending facts stay out,
 * and a group a read already published is left alone.
 */
export async function paintCachedLedgers(): Promise<void> {
  const auth = getAuthGeneration();
  const { groupOrder, groups, ledgerRead, lastBootstrappedAccountId, me } = useAppStore.getState();
  const viewerId = me?.id;
  if (viewerId === undefined || lastBootstrappedAccountId !== viewerId) return;
  const queue = groupOrder.filter(
    (groupId) => ledgerRead[groupId] === undefined && acceptedIn(groups[groupId]?.members, viewerId),
  );
  // A cache that cannot be read leaves that group to the network read.
  await drainGroups(queue, (groupId) => paintCachedLedger(groupId, auth, viewerId).catch(() => undefined));
}

async function paintCachedLedger(groupId: string, auth: number, viewerId: string): Promise<void> {
  const attempt = currentReadAttempt(groupReadKey(groupId));
  const ledger = await loadGroupLedger(groupId);
  if (ledger === null || ledger.blockedAtSeq !== null) return;
  const heads = expenseSummariesOf({ state: ledger.state, contents: new Map(), viewerId })
    .slice(0, RECENT_EXPENSES)
    .map(({ id }) => id);
  const contents = await loadContents(heads);
  const { groups, ledgerRead } = useAppStore.getState();
  const current = groups[groupId];
  if (
    getAuthGeneration() !== auth ||
    current === undefined ||
    !acceptedIn(current.members, viewerId) ||
    ledgerRead[groupId] !== undefined ||
    currentReadAttempt(groupReadKey(groupId)) !== attempt
  ) {
    return;
  }
  const projection = projectGroup({ meta: metadataOfSnapshot(current), ledger, contents, viewerId });
  useAppStore.getState().applyLedgerProjection({
    ...withCachedContent(projection, contents),
    status: { kind: "ready", lastSeq: ledger.lastSeq },
  });
}

function withCachedContent(projection: GroupProjection, contents: ContentVersions): GroupProjection {
  const recentExpenses = projection.snapshot.recentExpenses.filter(
    ({ id, versionNo }) => contents.get(id)?.has(versionNo) === true,
  );
  const kept = new Set(recentExpenses.map(({ id }) => id));
  return {
    snapshot: { ...projection.snapshot, recentExpenses },
    health: Object.fromEntries(Object.entries(projection.health).filter(([id]) => kept.has(id))),
  };
}

async function eventContext(
  groupId: string,
  events: readonly LedgerEvent[],
): Promise<{ state: GroupLedgerState; contents: ContentVersions }> {
  const { state } = await syncGroupLedger(groupId);
  const heads = new Map<string, number>();
  for (const event of events) {
    if (event.groupId !== groupId || event.expenseId === null) continue;
    const current = state.expenses.get(event.expenseId)?.current;
    if (current) heads.set(event.expenseId, current.versionNo);
  }
  const refs = [...heads].map(([expenseId, versionNo]) => ({ expenseId, versionNo }));
  return { state, contents: await contentsFor(groupId, refs) };
}

async function storeEvents(events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const { groups } = useAppStore.getState();
  const groupIds = new Set(events.flatMap(({ groupId, ledgerPosition }) =>
    ledgerPosition !== null && acceptedIn(groups[groupId]?.members, viewerId) ? [groupId] : []));
  const contexts = new Map(await Promise.all(
    [...groupIds].map(async (groupId) => [groupId, await eventContext(groupId, events)] as const),
  ));
  return events.flatMap((event) => {
    const context = contexts.get(event.groupId);
    const stored = storeEventOf({ event, state: context?.state ?? null, contents: context?.contents ?? new Map() });
    return stored === null ? [] : [stored];
  });
}

export async function loadLedgerActivity(before?: number): Promise<void> {
  const attempt = beginRead(ACTIVITY_READ_KEY);
  await trackedRead(
    ACTIVITY_READ_KEY,
    attempt,
    async () => {
      const events = await rpc(
        "get_ledger_activity",
        { p_before_id: before ?? Number.MAX_SAFE_INTEGER, p_limit: EVENT_PAGE_SIZE },
        decodeLedgerEvents,
      );
      return {
        items: await storeEvents(events),
        complete: events.length < EVENT_PAGE_SIZE,
        oldestWireId: events.at(-1)?.id ?? null,
      };
    },
    (page) => useAppStore.getState().applyActivity(page),
  );
}

export async function loadLedgerConversation(
  groupId: string,
  cursors?: ConversationPageCursors,
): Promise<Conversation | null> {
  const key = conversationReadKey(groupId);
  const attempt = beginRead(key);
  return await trackedRead(
    key,
    attempt,
    async () => {
      const page = await rpc("get_ledger_conversation", conversationArgs(groupId, cursors), decodeLedgerConversation);
      return { ...page, events: await storeEvents(page.events) };
    },
    (conversation) => publishConversation({ groupId, cursors, conversation }),
  );
}

async function readLedgerExpense(expenseId: string): Promise<{ context: ExpenseContext; health: ExpenseReadHealth }> {
  const locator = await rpc("get_ledger_expense_context", { p_expense_id: expenseId }, decodeLedgerExpenseContext);
  const [meta, state, history] = await Promise.all([
    rpc("get_group_ledger_metadata", { p_group_id: locator.groupId }, decodeGroupLedgerMetadata),
    completeLedger(locator.groupId),
    loadExpenseHistory(expenseId),
  ]);
  const folded = new Set(state.expenses.get(expenseId)?.versions.flatMap(({ valid, seq, versionNo }) =>
    valid ? [`${seq}:${versionNo}`] : []));
  const versions = new Map(history.versions.flatMap(({ seq, versionNo, authorId, createdAt, money }) =>
    money !== null && folded.has(`${seq}:${versionNo}`)
      ? [[versionNo, { expenseId, versionNo, authorId, createdAt, money }] as const]
      : []));
  const contents = new Map([[expenseId, history.contents]]);
  const health = expenseHealthOf({ state, contents, expenseId, chainValid: history.chainValid });
  if (health === null) throw new LedgerError("expense_not_found");
  const detail = expenseDetailOf({
    state,
    contents,
    expenseId,
    meta: {
      group: { id: meta.group.id, name: meta.group.name, kind: meta.group.kind },
      profiles: ledgerProfiles(meta),
      guestClaimLinkGenerations: new Map(locator.claimLinks.map(({ guestId, generation }) => [guestId, generation])),
      versions: new Map([[expenseId, versions]]),
    },
  });
  if (detail === null) throw new LedgerError("invalid_wire", { cause: "The shown version's content failed its attestation" });
  return { context: { detail, assignmentRoom: locator.assignmentRoom }, health };
}

/** Locates the expense, then projects its detail from the group's fold and the verified history. */
export function refreshLedgerExpense(expenseId: string): Promise<void> {
  const key = expenseReadKey(expenseId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    try {
      await trackedRead(key, attempt, () => readLedgerExpense(expenseId), ({ context, health }) => {
        useAppStore.getState().applyExpenseContext(context);
        useAppStore.getState().applyExpenseHealth({ [expenseId]: health });
      });
    } catch (error) {
      if (getAuthGeneration() === attempt.authGeneration) evictDeniedExpense(expenseId, error);
      throw error;
    }
  });
}

async function readLedgerSettlement(settlementId: string, groupId: string | undefined): Promise<Settlement> {
  const scope = groupId
    ?? (await rpc("get_ledger_settlement_group", { p_settlement_id: settlementId }, decodeLedgerSettlementGroup)).groupId;
  const settlement = settlementsOf(await completeLedger(scope)).find(({ id }) => id === settlementId);
  if (settlement === undefined) throw new LedgerError("settlement_not_found");
  return settlement;
}

/** Reads a payment, voided or not, from its group's fold; the locator only runs without a known group. */
export function refreshLedgerSettlement(settlementId: string, groupId?: string): Promise<void> {
  const key = settlementReadKey(settlementId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    try {
      await trackedRead(
        key,
        attempt,
        () => readLedgerSettlement(settlementId, groupId),
        (settlement) => useAppStore.getState().applySettlementDetail(settlement),
      );
    } catch (error) {
      if (getAuthGeneration() === attempt.authGeneration) evictDeniedSettlement(settlementId, error);
      throw error;
    }
  });
}

async function readSharedSpending(userId: string): Promise<SharedSpending> {
  const viewerId = await currentViewerId();
  if (userId === viewerId) throw new LedgerError("invalid_argument");
  const states = await Promise.all(acceptedGroupIds(viewerId).map(completeLedger));
  const total: SharedSpending = { expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 };
  for (const state of states) {
    const shared = sharedSpendingBetween(state, viewerId, userId);
    total.expenseCount += shared.expenseCount;
    total.totalCents += shared.totalCents;
    total.myShareCents += shared.myShareCents;
    total.theirShareCents += shared.theirShareCents;
  }
  return total;
}

/** Sums every accepted group's fold, so no total is published while any of them is unreadable. */
export function refreshLedgerSharedSpending(userId: string): Promise<void> {
  const key = sharedSpendingReadKey(userId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    await trackedRead(
      key,
      attempt,
      () => readSharedSpending(userId),
      (spending) => useAppStore.getState().applySharedSpending(userId, spending),
    );
  });
}

type ExpensePageRead = { page: ExpensePage; health: Record<string, ExpenseReadHealth> };

function newestFirst(a: ExpenseSummary, b: ExpenseSummary): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** The page after the cursor with its content opened, one request per group, and a total over every row. */
async function expensePage(input: {
  rows: readonly ExpenseSummary[];
  states: ReadonlyMap<string, GroupLedgerState>;
  viewerId: string;
  cursor: PageCursor | undefined;
  size: number;
}): Promise<ExpensePageRead> {
  const { cursor, size, viewerId } = input;
  const after = cursor === undefined
    ? input.rows
    : input.rows.filter(({ createdAt, id }) => createdAt < cursor.createdAt || (createdAt === cursor.createdAt && id < cursor.id));
  const chosen = after.slice(0, size);
  const chosenIds = new Set(chosen.map(({ id }) => id));
  const refsByGroup = new Map<string, ExpenseVersionRef[]>();
  for (const { groupId, id, versionNo } of chosen) {
    refsByGroup.set(groupId, [...refsByGroup.get(groupId) ?? [], { expenseId: id, versionNo }]);
  }
  const contents = new Map<string, Map<number, ContentV1>>();
  for (const scoped of await Promise.all([...refsByGroup].map(([groupId, refs]) => contentsFor(groupId, refs)))) {
    for (const [expenseId, versions] of scoped) contents.set(expenseId, versions);
  }
  const expenses: ExpenseSummary[] = [];
  const health: Record<string, ExpenseReadHealth> = {};
  for (const groupId of refsByGroup.keys()) {
    const state = input.states.get(groupId);
    if (state === undefined) continue;
    for (const row of expenseSummariesOf({ state, contents, viewerId })) {
      if (!chosenIds.has(row.id)) continue;
      expenses.push(row);
      const value = expenseHealthOf({ state, contents, expenseId: row.id, chainValid: null });
      if (value !== null) health[row.id] = value;
    }
  }
  const last = chosen.at(-1);
  return {
    page: {
      expenses: expenses.sort(newestFirst),
      nextCursor: after.length > size && last !== undefined ? { createdAt: last.createdAt, id: last.id } : null,
      complete: after.length <= size,
      total: input.rows.length,
    },
    health,
  };
}

/** Loads the group's next page below its list cursor; a page already loading is not asked again. */
export async function loadMoreLedgerExpenses(groupId: string): Promise<void> {
  const key = expensePageReadKey(groupId);
  const { expenseLists, reads } = useAppStore.getState();
  const list = expenseLists[groupId];
  if (list === undefined || list.complete || list.cursor === null || reads[key]?.status === "loading") return;
  const cursor = list.cursor;
  const attempt = beginRead(key);
  await trackedRead(
    key,
    attempt,
    async () => {
      const viewerId = await currentViewerId();
      const state = await completeLedger(groupId);
      const rows = expenseSummariesOf({ state, contents: new Map(), viewerId });
      return expensePage({ rows, states: new Map([[groupId, state]]), viewerId, cursor, size: GROUP_PAGE_SIZE });
    },
    ({ page, health }) => {
      useAppStore.getState().applyExpensePage(groupId, page);
      useAppStore.getState().applyExpenseHealth(health);
    },
  );
}

function involves(input: { state: GroupLedgerState; row: ExpenseSummary; viewerId: string }): boolean {
  const { state, row, viewerId } = input;
  if (row.creatorId === viewerId) return true;
  const participants = state.expenses.get(row.id)?.current?.money.participants ?? [];
  return participants.some((participant) =>
    participant.kind === "user"
      ? participant.userId === viewerId
      : state.guestClaims.get(participant.guestId) === viewerId);
}

/**
 * Cross-group bills: rows the viewer created or takes part in, active or
 * deleted, across every accepted group. Without a cursor the list reseeds.
 */
export async function loadMyLedgerExpenses(cursor?: PageCursor): Promise<void> {
  const attempt = beginRead(MY_EXPENSES_READ_KEY);
  await trackedRead(
    MY_EXPENSES_READ_KEY,
    attempt,
    async () => {
      const viewerId = await currentViewerId();
      const states = new Map(await Promise.all(acceptedGroupIds(viewerId).map(
        async (groupId) => [groupId, await completeLedger(groupId)] as const,
      )));
      const rows = [...states.values()]
        .flatMap((state) => expenseSummariesOf({ state, contents: new Map(), viewerId })
          .filter((row) => involves({ state, row, viewerId })))
        .sort(newestFirst);
      return expensePage({ rows, states, viewerId, cursor, size: PERSONAL_PAGE_SIZE });
    },
    ({ page, health }) => {
      useAppStore.getState().applyMyExpensePage(page, cursor === undefined);
      useAppStore.getState().applyExpenseHealth(health);
    },
  );
}
