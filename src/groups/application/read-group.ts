import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { type GroupLedgerState, type CachedGroupLedger } from "@/ledger/domain/fold";
import { expenseSummariesOf, type ContentVersions } from "@/ledger/domain/ledger-views";
import { type AppState, useAppStore } from "@/store/app-store";
import {
  conversationReadKey,
  expensePageReadKey,
  expenseReadKey,
  groupReadKey,
  settlementReadKey,
} from "@/store/read-keys";
import { metadataOfSnapshot, sameGroupMetadata, type OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { ExpenseReadHealth, ExpenseSummary } from "@/ledger/domain/expense-record";
import { forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { getSupabase } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { deleteCachedLedger, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { groupHasNewEvents, groupLeftBehind, groupMoneyPublished } from "@/groups/application/group-read-connections";
import { openGroupMetadata } from "./open-group-metadata";
import { hasStagedFacts, optimisticContents, optimisticLedgerState } from "@/ledger/application/pending-facts";
import { projectGroup, RECENT_EXPENSES, type GroupProjection } from "@/groups/domain/group-view";
import {
  savePrefetchedContents,
  loadLedger,
  loadLedgerFrom,
  type PrefetchedLedgerPage,
} from "@/ledger/application/load-ledger";
import { contentsFor, currentViewerId } from "@/ledger/application/ready-ledger";
import { departedMembersOf, invitedAgain, isAcceptedMember } from "@/groups/domain/membership";
import type { GroupExpenseContentRow } from "@/ledger/infrastructure/ledger-wire";
import { openChatMetadata } from "./open-messages";
import {
  beginRead,
  coalescedRead,
  currentReadAttempt,
  fenceRead,
  isCurrentRead,
  readInFlight,
  trackedRead,
} from "@/store/read-status";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";
import { lockedChat } from "../domain/message";
import { currentSession, type Session } from "@/shared/backend/session";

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
  | { kind: "ready"; meta: OpenedGroupMetadata; status: ReadyStatus; view: ReadyView; reachedSeq: number };

export type PrefetchedGroupRead = {
  snapshot: GroupSnapshot;
  digest: string;
  metadata: SealedGroupLedgerMetadata;
  ledger: PrefetchedLedgerPage;
  contents: GroupExpenseContentRow[];
};

type ReadyMetadata = {
  session: Session;
  meta: OpenedGroupMetadata;
  digest: { value: string; snapshot: GroupSnapshot } | null;
  reachedSeq: number;
};

const readyMetadata = new Map<string, ReadyMetadata>();
const overlayPublishes = new Map<string, number>();
const followUpReads = new WeakMap<Session, Set<string>>();
const heardVersions = new WeakMap<Session, Map<string, number>>();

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

export function dropGroupInvitedAgain(answered: OpenedGroupMetadata, atRequest: GroupSnapshot | undefined): boolean {
  const state = useAppStore.getState();
  const groupId = answered.group.id;
  if (
    !invitedAgain({
      held: state.groups[groupId]?.members,
      atRequest: atRequest?.members,
      answered: answered.members,
      viewerId: state.me?.id,
    })
  )
    return false;
  state.removeGroup(groupId);
  fenceDroppedGroupReads([groupId], state);
  return true;
}

async function ledgerStatus(groupId: string, ledger: CachedGroupLedger): Promise<ReadyStatus | LockedStatus> {
  if (ledger.blockedAtSeq !== null) return { kind: "locked", blockedAtSeq: ledger.blockedAtSeq };
  try {
    await currentEpochKey(groupId);
  } catch (error) {
    if (error instanceof RequestError && error.code === "group_locked") return { kind: "locked", blockedAtSeq: null };
    throw error;
  }
  return { kind: "ready", lastSeq: ledger.lastSeq };
}

async function readGroupLedger(groupId: string, prefetched: PrefetchedGroupRead | null): Promise<GroupLedgerRead> {
  const session = currentSession();
  const viewerId = await currentViewerId();
  if (prefetched !== null && !session.isCurrent()) throw new RequestError("unauthenticated");
  const sealedMetadata = prefetched === null ? readSealedGroupMetadata(groupId) : Promise.resolve(prefetched.metadata);
  const metadataRead = sealedMetadata.then(openChatMetadata).then((chat) => openGroupMetadata(groupId, chat));
  let reachedSeq = 0;
  const onReached = (seq: number) => {
    reachedSeq = seq;
  };
  const syncLedger = () =>
    prefetched === null ? loadLedger(groupId, onReached) : loadLedgerFrom(groupId, prefetched.ledger, onReached);
  let ledgerRead: Promise<CachedGroupLedger> | null = null;
  if (isAcceptedMember(useAppStore.getState().groups[groupId]?.members, viewerId)) {
    ledgerRead = syncLedger();
    ledgerRead.catch(() => undefined);
  }
  const { meta, profileOpened } = await metadataRead;
  if (prefetched !== null && !session.isCurrent()) throw new RequestError("unauthenticated");
  if (!isAcceptedMember(meta.members, viewerId)) return { kind: "invited", meta };
  // Without an opened profile the group stays locked, whatever the ledger folds to.
  const ledger = await (ledgerRead ?? syncLedger());
  if (prefetched !== null) {
    session.assertCurrent();
    await savePrefetchedContents(groupId, prefetched.contents);
  }
  const status: ReadyStatus | LockedStatus = profileOpened
    ? await ledgerStatus(groupId, ledger)
    : { kind: "locked", blockedAtSeq: ledger.blockedAtSeq };
  if (status.kind === "locked") return { kind: "locked", meta, status };
  return { kind: "ready", meta, status, view: await readyView({ groupId, meta, ledger, viewerId }), reachedSeq };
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
    contents.set(expenseId, new Map([...(contents.get(expenseId) ?? []), ...versions]));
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
function dropRefusedCreates(input: {
  groupId: string;
  shown: readonly ExpenseSummary[];
  state: GroupLedgerState;
}): void {
  const { groupId, shown, state } = input;
  const gone = new Set(shown.flatMap(({ id }) => (state.expenses.has(id) ? [] : [id])));
  if (gone.size === 0) return;
  useAppStore.getState().patch((store) => {
    const list = store.expenseLists[groupId];
    return {
      expenses: Object.fromEntries(Object.entries(store.expenses).filter(([id]) => !gone.has(id))),
      expenseHealth: Object.fromEntries(Object.entries(store.expenseHealth).filter(([id]) => !gone.has(id))),
      expenseLists:
        list === undefined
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

export function publishReadFailure(groupId: string, error: unknown): void {
  publishStatus(groupId, { kind: "error", code: error instanceof RequestError ? error.code : "unknown" });
}

function publishGroupLedger(read: GroupLedgerRead, digest: string | null): GroupSnapshot | undefined {
  if (read.kind === "ready") {
    const session = currentSession();
    const held = readyMetadata.get(read.meta.group.id);
    const reachedSeq = held?.session === session ? held.reachedSeq : 0;
    const entry: ReadyMetadata = { session, meta: read.meta, digest: null, reachedSeq };
    readyMetadata.set(read.meta.group.id, entry);
    const committed = publishReady(read.view, read.status);
    if (committed !== undefined) {
      entry.reachedSeq = read.reachedSeq;
      if (digest !== null) entry.digest = { value: digest, snapshot: committed };
    }
    return committed;
  }
  useAppStore.getState().applyLedgerMetadata([read.meta]);
  if (read.kind === "locked") publishStatus(read.meta.group.id, read.status);
  return undefined;
}

async function readLedgerProjection(groupId: string, prefetched: PrefetchedGroupRead | null): Promise<void> {
  const key = groupReadKey(groupId);
  const attempt = beginRead(key);
  const atRequest = useAppStore.getState().groups[groupId];
  const previousEventId = atRequest?.lastEventId ?? null;
  let read: GroupLedgerRead | null;
  let previousHealth: Readonly<Record<string, ExpenseReadHealth>> | undefined;
  let committed: GroupSnapshot | undefined;
  try {
    read = await trackedRead(
      key,
      attempt,
      () => readGroupLedger(groupId, prefetched),
      (value) => {
        if (prefetched !== null && !sameGroupMetadata(useAppStore.getState().groups[groupId], prefetched.snapshot))
          return;
        // Group summaries can advance recorded health without refreshing an open expense's history.
        if (value.kind === "ready") previousHealth = useAppStore.getState().expenseHealth;
        if (value.kind === "invited") dropGroupInvitedAgain(value.meta, atRequest);
        committed = publishGroupLedger(value, prefetched?.digest ?? null);
      },
    );
  } catch (error) {
    if (error instanceof RequestError && error.code === "not_a_member") {
      useAppStore.getState().removeGroup(groupId);
      readyMetadata.delete(groupId);
      await deleteCachedLedger(groupId);
    } else {
      publishReadFailure(groupId, error);
    }
    throw error;
  }
  if (read === null) return;
  const state = useAppStore.getState();
  if (
    read.kind === "ready" &&
    previousHealth !== undefined &&
    committed !== undefined &&
    state.groups[groupId] === committed &&
    isCurrentRead(key, attempt)
  ) {
    groupMoneyPublished.call({ groupId, state: read.view.confirmed, previousHealth });
  }
  const lastEventId = state.groups[groupId]?.lastEventId ?? null;
  if (prefetched === null && previousEventId !== null && lastEventId !== null && lastEventId > previousEventId) {
    groupHasNewEvents.call(groupId);
  }
}

/**
 * Asks for a group once more when a read left its money behind. Once per group and version, so a server that keeps
 * answering an older one cannot cause a loop.
 */
function readAgainIfBehind(groupId: string, session: Session): void {
  const shown = useAppStore.getState().groups[groupId];
  if (!session.isCurrent() || shown === undefined || moneyCaughtUp(groupId) || readInFlight(groupReadKey(groupId)))
    return;
  const asked = followUpReads.get(session) ?? new Set<string>();
  const version = `${groupId}:${newestVersionOf(shown, session)}`;
  if (asked.has(version)) return;
  followUpReads.set(session, asked.add(version));
  groupLeftBehind.call(groupId);
}

/** Answers with the read itself; the check for a follow-up runs beside it. */
function readThenCatchUp(groupId: string, prefetched: PrefetchedGroupRead | null): Promise<void> {
  const session = currentSession();
  const read = coalescedRead(groupReadKey(groupId), () => readLedgerProjection(groupId, prefetched));
  void read.then(
    () => readAgainIfBehind(groupId, session),
    () => undefined,
  );
  return read;
}

/**
 * Metadata and an accepted member's ledger, read side by side; invited
 * groups publish metadata only and are never shown as an empty balance.
 */
export function readGroup(requested: string): Promise<void> {
  return readThenCatchUp(requested.toLowerCase(), null);
}

export async function readGroupFrom(requested: string, prefetched: PrefetchedGroupRead): Promise<void> {
  const groupId = requested.toLowerCase();
  if (readInFlight(groupReadKey(groupId))) return;
  await readThenCatchUp(groupId, prefetched);
}

export function readyMetadataDigest(groupId: string): string | null {
  const entry = readyMetadata.get(groupId);
  if (!entry?.session.isCurrent() || entry.digest === null) return null;
  const { groups, ledgerRead } = useAppStore.getState();
  const group = groups[groupId];
  const read = ledgerRead[groupId];
  if (
    read?.kind !== "ready" ||
    read.pending === true ||
    lockedChat(group?.lastMessage) ||
    !sameGroupMetadata(group, entry.digest.snapshot)
  ) {
    return null;
  }
  return entry.digest.value;
}

/** Remembers the version an answer brought, so an answer that is not used still gets the group read. */
export function hearGroupVersion(groupId: string, ledgerVersion: number): void {
  const session = currentSession();
  const heard = heardVersions.get(session) ?? new Map<string, number>();
  heardVersions.set(session, heard.set(groupId, Math.max(heard.get(groupId) ?? 0, ledgerVersion)));
}

function newestVersionOf({ group }: GroupSnapshot, session: Session): number {
  return Math.max(group.ledgerVersion, heardVersions.get(session)?.get(group.id) ?? 0);
}

/** Whether the money shown was read as ready no earlier than the newest version of the group any answer brought. */
export function moneyCaughtUp(groupId: string): boolean {
  const read = readyMetadata.get(groupId);
  const { groups, ledgerRead } = useAppStore.getState();
  const shown = groups[groupId];
  const money = ledgerRead[groupId];
  return (
    read !== undefined &&
    read.session.isCurrent() &&
    shown !== undefined &&
    money?.kind === "ready" &&
    newestVersionOf(shown, read.session) <= Math.max(money.lastSeq, read.reachedSeq)
  );
}

/** What the group shows now, with the archive flag, dm state, and overview its last ready read reported. */
function shownMetadata(shown: GroupSnapshot, read: OpenedGroupMetadata): OpenedGroupMetadata {
  return {
    group: shown.group,
    dmCounterparty: shown.dmCounterparty,
    dmState: read.dmState,
    members: shown.members,
    lastEventId: shown.lastEventId,
    unreadCount: shown.unreadCount,
    lastMessage: shown.lastMessage,
    lastActivityAt: shown.lastActivityAt,
    financialHistorySharedAt: shown.financialHistorySharedAt,
    archivedAt: read.archivedAt,
    formerMembers: departedMembersOf(shown),
    overview: read.overview,
  };
}

/**
 * Republishes a group this account already read as ready from its cached fold and this device's pending facts, without
 * a request for the ledger. The group is marked pending while any of those facts is shown. When calls overlap, the
 * latest one publishes.
 */
export async function showPendingFacts(groupId: string, session: Session): Promise<void> {
  if (!session.isCurrent()) return;
  const ticket = (overlayPublishes.get(groupId) ?? 0) + 1;
  overlayPublishes.set(groupId, ticket);
  const read = readyMetadata.get(groupId);
  const viewerId = useAppStore.getState().me?.id;
  if (read?.session !== session || viewerId === undefined) return;
  const ledger = await readCachedLedger(groupId);
  if (!session.isCurrent()) return;
  const shown = useAppStore.getState().groups[groupId];
  if (ledger === null || ledger.blockedAtSeq !== null || shown === undefined) return;
  const view = await readyView({ groupId, meta: shownMetadata(shown, read.meta), ledger, viewerId });
  if (overlayPublishes.get(groupId) !== ticket || !session.isCurrent()) return;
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

/**
 * Paints each accepted group from its cached confirmed fold as a stale read before any network read answers, so money
 * shows as loading until a read confirms it. Pending facts stay out, and a group a read already published is left alone.
 */
export async function showCachedGroups(): Promise<void> {
  const session = currentSession();
  const sessionViewerId = await getSupabase()
    .auth.getSession()
    .then(
      ({ data }) => data.session?.user.id,
      () => undefined,
    );
  const { groupOrder, groups, ledgerRead, lastBootstrappedAccountId, me } = useAppStore.getState();
  const viewerId = me?.id;
  if (
    !session.isCurrent() ||
    viewerId === undefined ||
    lastBootstrappedAccountId !== viewerId ||
    sessionViewerId !== viewerId
  ) {
    return;
  }
  const queue = groupOrder.filter(
    (groupId) => ledgerRead[groupId] === undefined && isAcceptedMember(groups[groupId]?.members, viewerId),
  );
  // A cache that cannot be read leaves that group to the network read.
  await drainGroups(queue, (groupId) => showCachedGroup(groupId, session, viewerId).catch(() => undefined));
}

async function showCachedGroup(groupId: string, session: Session, viewerId: string): Promise<void> {
  const attempt = currentReadAttempt(groupReadKey(groupId));
  const ledger = await readCachedLedger(groupId);
  if (!session.isCurrent() || ledger === null || ledger.blockedAtSeq !== null) return;
  const heads = expenseSummariesOf({ state: ledger.state, contents: new Map(), viewerId })
    .slice(0, RECENT_EXPENSES)
    .map(({ id }) => id);
  const contents = await readCachedContents(heads);
  const { groups, ledgerRead } = useAppStore.getState();
  const current = groups[groupId];
  if (
    !session.isCurrent() ||
    current === undefined ||
    !isAcceptedMember(current.members, viewerId) ||
    ledgerRead[groupId] !== undefined ||
    currentReadAttempt(groupReadKey(groupId)) !== attempt
  ) {
    return;
  }
  const projection = projectGroup({
    meta: metadataOfSnapshot(current),
    ledger,
    shown: ledger.state,
    contents,
    viewerId,
    moneyConfirmed: false,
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
