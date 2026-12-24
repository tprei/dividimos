import type { SealedGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { expenseSummariesOf, settlementsOf, type ContentVersions } from "@/lib/ledger/facts/projection";
import {
  conversationReadKey,
  expensePageReadKey,
  expenseReadKey,
  groupReadKey,
  settlementReadKey,
  type AppState,
  useAppStore,
} from "@/stores/app-store";
import { metadataOfSnapshot, sameGroupMetadata, type OpenedGroupMetadata } from "@/stores/app-store-merge";
import type { ChatMessage } from "@/conversations/domain/message";
import type { ChatLastMessage, GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { forgetLandedAttemptIds } from "./attempt-ids";
import { reconcileChat } from "./chat-reconcile";
import { getSupabase } from "./client";
import { getAuthGeneration } from "@/shared/backend/session";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync } from "./keyring";
import { deleteGroupLedger, loadContents, loadGroupLedger, type CachedGroupLedger } from "./ledger-cache";
import { loadConversation } from "./ledger-conversation-read";
import { refreshExpense } from "./ledger-expense-read";
import { openGroupMetadata } from "./ledger-group-metadata";
import { hasStagedFacts, optimisticContents, optimisticLedgerState } from "./ledger-optimistic";
import { projectGroup, RECENT_EXPENSES, type GroupProjection } from "./ledger-projection";
import { savePrefetchedContents, syncGroupLedger, syncGroupLedgerFrom, type PrefetchedLedgerPage } from "./ledger-read";
import { acceptedGroupIds, acceptedIn, contentsFor, currentViewerId } from "./ledger-read-context";
import { refreshSettlement } from "./ledger-settlement-read";
import type { GroupExpenseContentRow } from "./ledger-wire";
import { openChatMetadata } from "./open-sealed-chat";
import {
  beginRead,
  coalescedRead,
  currentReadAttempt,
  fenceRead,
  isCurrentRead,
  readInFlight,
  trackedRead,
} from "./read-attempt";
import { readSealedGroupMetadata } from "./sealed-chat-read";

const VISIBLE_SYNC_CONCURRENCY = 4;

type ReadyStatus = Extract<LedgerReadStatus, { kind: "ready" }>;
type LockedStatus = Extract<LedgerReadStatus, { kind: "locked" }>;

type ReadyView = {
  confirmed: GroupLedgerState;
  state: GroupLedgerState;
  pending: boolean;
  projection: GroupProjection;
};

type GroupLedgerRead =
  | { kind: "invited"; meta: OpenedGroupMetadata }
  | { kind: "locked"; meta: OpenedGroupMetadata; status: LockedStatus }
  | { kind: "ready"; meta: OpenedGroupMetadata; status: ReadyStatus; view: ReadyView };

export type PrefetchedGroupRead = {
  snapshot: GroupSnapshot;
  digest: string;
  metadata: SealedGroupLedgerMetadata;
  ledger: PrefetchedLedgerPage;
  contents: GroupExpenseContentRow[];
};

type ReadyMetadata = {
  auth: number;
  meta: OpenedGroupMetadata;
  digest: { value: string; snapshot: GroupSnapshot } | null;
};

const readyMetadata = new Map<string, ReadyMetadata>();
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

async function readGroupLedger(groupId: string, prefetched: PrefetchedGroupRead | null): Promise<GroupLedgerRead> {
  const auth = getAuthGeneration();
  const viewerId = await currentViewerId();
  if (prefetched !== null && getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const sealedMetadata = prefetched === null
    ? readSealedGroupMetadata(groupId)
    : Promise.resolve(prefetched.metadata);
  const metadataRead = sealedMetadata
    .then(openChatMetadata)
    .then((chat) => openGroupMetadata(groupId, chat));
  let ledgerRead: Promise<CachedGroupLedger> | null = null;
  if (acceptedIn(useAppStore.getState().groups[groupId]?.members, viewerId)) {
    ledgerRead = prefetched === null ? syncGroupLedger(groupId) : syncGroupLedgerFrom(groupId, prefetched.ledger);
    ledgerRead.catch(() => undefined);
  }
  const { meta, profileOpened } = await metadataRead;
  if (prefetched !== null && getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  if (!acceptedIn(meta.members, viewerId)) return { kind: "invited", meta };
  // Without an opened profile the group stays locked, whatever the ledger folds to.
  const ledger = await (ledgerRead ?? (
    prefetched === null ? syncGroupLedger(groupId) : syncGroupLedgerFrom(groupId, prefetched.ledger)
  ));
  if (prefetched !== null) {
    if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
    await savePrefetchedContents(groupId, prefetched.contents);
  }
  const status: ReadyStatus | LockedStatus = profileOpened
    ? await ledgerStatus(groupId, ledger)
    : { kind: "locked", blockedAtSeq: ledger.blockedAtSeq };
  if (status.kind === "locked") return { kind: "locked", meta, status };
  return { kind: "ready", meta, status, view: await readyView({ groupId, meta, ledger, viewerId }) };
}

/** The confirmed fold with this device's pending facts on top, and the newest heads' content opened. */
async function readyView(input: {
  groupId: string;
  meta: OpenedGroupMetadata;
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
  const projection = projectGroup({ meta, ledger, shown: state, contents, viewerId, moneyConfirmed: true });
  return { confirmed: ledger.state, state, pending: hasStagedFacts(ledger.state), projection };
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

function publishReady(view: ReadyView, status: ReadyStatus): GroupSnapshot | undefined {
  const groupId = view.projection.snapshot.group.id;
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId !== undefined) forgetLandedAttemptIds(viewerId, groupId, view.confirmed);
  const shown = useAppStore.getState().groups[groupId]?.recentExpenses ?? [];
  const marked: ReadyStatus = view.pending ? { ...status, pending: true } : status;
  const committed = useAppStore.getState().applyLedgerProjection({ ...view.projection, status: marked });
  if (committed !== undefined) dropRefusedCreates({ groupId, shown, state: view.state });
  return committed;
}

function publishStatus(groupId: string, status: LedgerReadStatus): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (snapshot !== undefined) useAppStore.getState().applyLedgerProjection({ snapshot, status, health: {} });
}

function publishGroupLedger(read: GroupLedgerRead, digest: string | null): GroupSnapshot | undefined {
  if (read.kind === "ready") {
    const entry: ReadyMetadata = { auth: getAuthGeneration(), meta: read.meta, digest: null };
    readyMetadata.set(read.meta.group.id, entry);
    const committed = publishReady(read.view, read.status);
    if (digest !== null && committed !== undefined) entry.digest = { value: digest, snapshot: committed };
    return committed;
  }
  useAppStore.getState().applyLedgerMetadata([read.meta]);
  if (read.kind === "locked") publishStatus(read.meta.group.id, read.status);
  return undefined;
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
      void refreshExpense(id).catch(() => undefined);
    }
  }
  const settlements = Object.values(settlementDetails).filter((detail) => detail.groupId === groupId);
  if (settlements.length === 0) return;
  const statuses = new Map(settlementsOf(state).map(({ id, status }) => [id, status]));
  for (const { id, status } of settlements) {
    if (statuses.get(id) !== status) void refreshSettlement(id, groupId).catch(() => undefined);
  }
}

async function readLedgerProjection(groupId: string, prefetched: PrefetchedGroupRead | null): Promise<void> {
  const key = groupReadKey(groupId);
  const attempt = beginRead(key);
  const previousEventId = useAppStore.getState().groups[groupId]?.lastEventId ?? null;
  let read: GroupLedgerRead | null;
  let previousHealth: Readonly<Record<string, ExpenseReadHealth>> | undefined;
  let committed: GroupSnapshot | undefined;
  try {
    read = await trackedRead(key, attempt, () => readGroupLedger(groupId, prefetched), (value) => {
      if (prefetched !== null && !sameGroupMetadata(useAppStore.getState().groups[groupId], prefetched.snapshot)) return;
      // Group summaries can advance recorded health without refreshing an open expense's history.
      if (value.kind === "ready") previousHealth = useAppStore.getState().expenseHealth;
      committed = publishGroupLedger(value, prefetched?.digest ?? null);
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
    && committed !== undefined
    && state.groups[groupId] === committed
    && isCurrentRead(key, attempt)
  ) {
    refreshStaleLedgerDetails({ groupId, state: read.view.confirmed, previousHealth });
  }
  const lastEventId = state.groups[groupId]?.lastEventId ?? null;
  const chatLoaded = (state.conversations[groupId]?.messages.length ?? 0) > 0;
  if (prefetched === null && chatLoaded && previousEventId !== null && lastEventId !== null && lastEventId > previousEventId) {
    void loadConversation(groupId);
  }
}

/**
 * Metadata and an accepted member's ledger, read side by side; invited
 * groups publish metadata only and are never shown as an empty balance.
 */
export function refreshLedgerProjection(requested: string): Promise<void> {
  const groupId = requested.toLowerCase();
  return coalescedRead(groupReadKey(groupId), () => readLedgerProjection(groupId, null));
}

export async function refreshLedgerProjectionFrom(requested: string, prefetched: PrefetchedGroupRead): Promise<void> {
  const groupId = requested.toLowerCase();
  const key = groupReadKey(groupId);
  if (readInFlight(key)) return;
  await coalescedRead(key, () => readLedgerProjection(groupId, prefetched));
}

export function readyMetadataDigest(groupId: string): string | null {
  const entry = readyMetadata.get(groupId);
  if (entry?.auth !== getAuthGeneration() || entry.digest === null) return null;
  const { groups, ledgerRead } = useAppStore.getState();
  const group = groups[groupId];
  const read = ledgerRead[groupId];
  if (read?.kind !== "ready" || read.pending === true || lockedChat(group?.lastMessage)
    || !sameGroupMetadata(group, entry.digest.snapshot)) {
    return null;
  }
  return entry.digest.value;
}

/** What the group shows now, with the archive flag, dm state, and former members its last ready read reported. */
function shownMetadata(shown: GroupSnapshot, read: OpenedGroupMetadata): OpenedGroupMetadata {
  return {
    group: shown.group, dmCounterparty: shown.dmCounterparty, dmState: read.dmState, members: shown.members, lastEventId: shown.lastEventId,
    unreadCount: shown.unreadCount, lastMessage: shown.lastMessage, lastActivityAt: shown.lastActivityAt,
    financialHistorySharedAt: shown.financialHistorySharedAt, archivedAt: read.archivedAt,
    formerMembers: read.formerMembers, overview: read.overview,
  };
}

/**
 * Republishes a group this account already read as ready from its cached fold and this device's pending facts, without
 * a request for the ledger. The group is marked pending while any of those facts is shown. When calls overlap, the
 * latest one publishes.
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

export async function drainGroups(queue: string[], run: (groupId: string) => Promise<void>): Promise<void> {
  const drain = async (): Promise<void> => {
    for (let groupId = queue.shift(); groupId !== undefined; groupId = queue.shift()) {
      await run(groupId);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISIBLE_SYNC_CONCURRENCY, queue.length) }, drain));
}

async function drainLedgerReads(
  filter: (groupId: string) => boolean,
  refresh: (groupId: string) => Promise<unknown>,
): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined || getAuthGeneration() !== auth) return;
  await drainGroups(acceptedGroupIds(viewerId).filter(filter), async (groupId) => {
    if (getAuthGeneration() !== auth) return;
    // Each failure is already published as that group's read status.
    await refresh(groupId).catch(() => undefined);
  });
}

function lockedChat(row: ChatMessage | ChatLastMessage | null | undefined): boolean {
  return row !== null && row !== undefined && "status" in row && row.status === "locked";
}

export function lockedReadsOf(groupId: string): { projection: boolean; conversation: boolean } {
  const { ledgerRead, groups, conversations } = useAppStore.getState();
  const read = ledgerRead[groupId];
  return {
    projection: read?.kind !== "ready" || read.pending === true || lockedChat(groups[groupId]?.lastMessage),
    conversation: conversations[groupId]?.messages.some(lockedChat) ?? false,
  };
}

export function refreshLockedLedgers(): Promise<void> {
  return drainLedgerReads((groupId) => {
    const locked = lockedReadsOf(groupId);
    return locked.projection || locked.conversation;
  }, async (groupId) => {
    const locked = lockedReadsOf(groupId);
    if (locked.conversation) reconcileChat(groupId);
    if (locked.projection) await refreshLedgerProjection(groupId);
  });
}

/**
 * Paints each accepted group from its cached confirmed fold as a stale read before any network read answers, so money
 * shows as loading until a read confirms it. Pending facts stay out, and a group a read already published is left alone.
 */
export async function paintCachedLedgers(): Promise<void> {
  const auth = getAuthGeneration();
  const sessionViewerId = await getSupabase().auth.getSession().then(
    ({ data }) => data.session?.user.id,
    () => undefined,
  );
  const { groupOrder, groups, ledgerRead, lastBootstrappedAccountId, me } = useAppStore.getState();
  const viewerId = me?.id;
  if (
    getAuthGeneration() !== auth || viewerId === undefined || lastBootstrappedAccountId !== viewerId ||
    sessionViewerId !== viewerId
  ) {
    return;
  }
  const queue = groupOrder.filter(
    (groupId) => ledgerRead[groupId] === undefined && acceptedIn(groups[groupId]?.members, viewerId),
  );
  // A cache that cannot be read leaves that group to the network read.
  await drainGroups(queue, (groupId) => paintCachedLedger(groupId, auth, viewerId).catch(() => undefined));
}

async function paintCachedLedger(groupId: string, auth: number, viewerId: string): Promise<void> {
  const attempt = currentReadAttempt(groupReadKey(groupId));
  const ledger = await loadGroupLedger(groupId);
  if (getAuthGeneration() !== auth || ledger === null || ledger.blockedAtSeq !== null) return;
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
  const projection = projectGroup({
    meta: metadataOfSnapshot(current), ledger, shown: ledger.state, contents, viewerId, moneyConfirmed: false,
  });
  useAppStore.getState().applyLedgerProjection({
    ...withCachedContent(projection, contents),
    status: { kind: "stale", lastSeq: ledger.lastSeq },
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

