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
import {
  metadataFromAnswer,
  sameGroupMetadata,
  type OpenedGroupMetadata,
} from "@/groups/domain/group-snapshot";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { ExpenseReadHealth, ExpenseSummary } from "@/ledger/domain/expense-record";
import { forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { deleteCachedLedger, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { groupHasNewEvents, groupMoneyPublished } from "@/groups/application/group-read-connections";
import { openGroupMetadata } from "./open-group-metadata";
import { hasStagedFacts, optimisticContents, optimisticLedgerState } from "@/ledger/application/pending-facts";
import { projectGroup, RECENT_EXPENSES } from "@/groups/domain/group-view";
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
  fenceRead,
  inFlightRead,
  isCurrentRead,
  trackedRead,
} from "@/store/read-status";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";
import { lockedChat } from "../domain/message";
import { currentSession, type Session } from "@/shared/backend/session";

const VISIBLE_SYNC_CONCURRENCY = 4;

type ReadyStatus = Extract<LedgerReadStatus, { kind: "ready" }>;
type LockedStatus = Extract<LedgerReadStatus, { kind: "locked" }>;

type ReadyView = {
  ledger: CachedGroupLedger;
  state: GroupLedgerState;
  contents: ContentVersions;
  pending: boolean;
  viewerId: string;
};

type GroupLedgerRead = { meta: OpenedGroupMetadata; sentAt: number } & (
  | { kind: "invited" }
  | { kind: "locked"; status: LockedStatus }
  | { kind: "ready"; status: ReadyStatus; view: ReadyView }
);

export type PrefetchedGroupRead = {
  sentAt: number;
  snapshot: GroupSnapshot;
  digest: string;
  metadata: SealedGroupLedgerMetadata;
  ledger: PrefetchedLedgerPage;
  contents: GroupExpenseContentRow[];
};

type ReadyMetadata = {
  session: Session;
  meta: OpenedGroupMetadata;
  sentAt: number;
  ledgerVersion: number;
  digest: { value: string; snapshot: GroupSnapshot } | null;
};

const readyMetadata = new Map<string, ReadyMetadata>();
const overlayPublishes = new Map<string, number>();
let groupRequestsSent = 0;

/** Numbers a request for groups as it leaves; one that leaves later counts above it. */
export function nextGroupRequest(): number {
  groupRequestsSent += 1;
  return groupRequestsSent;
}

export function groupRequestMark(): number {
  return groupRequestsSent;
}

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
  if (!invitedAgain({
    held: state.groups[groupId]?.members,
    atRequest: atRequest?.members,
    answered: answered.members,
    viewerId: state.me?.id,
  })) return false;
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
  const sentAt = prefetched?.sentAt ?? nextGroupRequest();
  const sealedMetadata = prefetched === null
    ? readSealedGroupMetadata(groupId)
    : Promise.resolve(prefetched.metadata);
  const metadataRead = sealedMetadata
    .then(openChatMetadata)
    .then((chat) => openGroupMetadata(groupId, chat));
  let ledgerRead: Promise<CachedGroupLedger> | null = null;
  if (isAcceptedMember(useAppStore.getState().groups[groupId]?.members, viewerId)) {
    ledgerRead = prefetched === null ? loadLedger(groupId) : loadLedgerFrom(groupId, prefetched.ledger);
    ledgerRead.catch(() => undefined);
  }
  const { meta, profileOpened } = await metadataRead;
  if (prefetched !== null && !session.isCurrent()) throw new RequestError("unauthenticated");
  if (!isAcceptedMember(meta.members, viewerId)) return { kind: "invited", meta, sentAt };
  // Without an opened profile the group stays locked, whatever the ledger folds to.
  const ledger = await (ledgerRead ?? (
    prefetched === null ? loadLedger(groupId) : loadLedgerFrom(groupId, prefetched.ledger)
  ));
  if (prefetched !== null) {
    session.assertCurrent();
    await savePrefetchedContents(groupId, prefetched.contents);
  }
  const status: ReadyStatus | LockedStatus = profileOpened
    ? await ledgerStatus(groupId, ledger)
    : { kind: "locked", blockedAtSeq: ledger.blockedAtSeq };
  if (status.kind === "locked") return { kind: "locked", meta, sentAt, status };
  return { kind: "ready", meta, sentAt, status, view: await readyView({ groupId, ledger, viewerId }) };
}

/** The confirmed fold with this device's pending facts on top, and the newest heads' content opened. */
async function readyView(input: {
  groupId: string;
  ledger: CachedGroupLedger;
  viewerId: string;
}): Promise<ReadyView> {
  const { groupId, ledger, viewerId } = input;
  const state = optimisticLedgerState(ledger.state);
  const pending = optimisticContents(ledger.state);
  const heads = expenseSummariesOf({ state, contents: new Map(), viewerId })
    .slice(0, RECENT_EXPENSES)
    .flatMap(({ id, versionNo }) => (pending.get(id)?.has(versionNo) ? [] : [{ expenseId: id, versionNo }]));
  const contents = await contentsFor(groupId, heads);
  for (const [expenseId, versions] of pending) {
    contents.set(expenseId, new Map([...contents.get(expenseId) ?? [], ...versions]));
  }
  return { ledger, state, contents, pending: hasStagedFacts(ledger.state), viewerId };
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

function publishReady(meta: OpenedGroupMetadata, view: ReadyView, status: ReadyStatus): GroupSnapshot | undefined {
  const groupId = meta.group.id;
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId !== undefined) forgetLandedAttemptIds(viewerId, groupId, view.ledger.state);
  const shown = useAppStore.getState().groups[groupId]?.recentExpenses ?? [];
  const marked: ReadyStatus = view.pending ? { ...status, pending: true } : status;
  const projection = projectGroup({
    meta, ledger: view.ledger, shown: view.state, contents: view.contents, viewerId: view.viewerId, moneyConfirmed: true,
  });
  const committed = useAppStore.getState().applyLedgerProjection({ ...projection, status: marked });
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

function publishGroupLedger(read: GroupLedgerRead, prefetched: PrefetchedGroupRead | null): GroupSnapshot | undefined {
  const groupId = read.meta.group.id;
  const meta = prefetched === null
    ? read.meta
    : metadataFromAnswer(read.meta, prefetched.snapshot, useAppStore.getState().groups[groupId]);
  if (meta === null) return undefined;
  if (read.kind === "ready") {
    const entry: ReadyMetadata = {
      session: currentSession(), meta, sentAt: read.sentAt, ledgerVersion: read.meta.group.ledgerVersion, digest: null,
    };
    readyMetadata.set(groupId, entry);
    const committed = publishReady(meta, read.view, read.status);
    if (prefetched !== null && meta === read.meta && committed !== undefined) {
      entry.digest = { value: prefetched.digest, snapshot: committed };
    }
    return committed;
  }
  if (meta === read.meta) useAppStore.getState().applyLedgerMetadata([meta]);
  if (read.kind === "locked") publishStatus(groupId, read.status);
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
    read = await trackedRead(key, attempt, () => readGroupLedger(groupId, prefetched), (value) => {
      // Group summaries can advance recorded health without refreshing an open expense's history.
      if (value.kind === "ready") previousHealth = useAppStore.getState().expenseHealth;
      if (value.kind === "invited") dropGroupInvitedAgain(value.meta, atRequest);
      committed = publishGroupLedger(value, prefetched);
    });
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
    read.kind === "ready"
    && previousHealth !== undefined
    && committed !== undefined
    && state.groups[groupId] === committed
    && isCurrentRead(key, attempt)
  ) {
    groupMoneyPublished.call({ groupId, state: read.view.ledger.state, previousHealth });
  }
  const lastEventId = state.groups[groupId]?.lastEventId ?? null;
  if (prefetched === null && previousEventId !== null && lastEventId !== null && lastEventId > previousEventId) {
    groupHasNewEvents.call(groupId);
  }
}

/**
 * Metadata and an accepted member's ledger, read side by side; invited
 * groups publish metadata only and are never shown as an empty balance.
 */
export function readGroup(requested: string): Promise<void> {
  const groupId = requested.toLowerCase();
  return coalescedRead(groupReadKey(groupId), () => readLedgerProjection(groupId, null));
}

/** Whether this answer would leave the group as it is shown, or belongs to an older ledger than the one shown. */
function bringsNothing(groupId: string, { sentAt, snapshot, digest, metadata }: PrefetchedGroupRead): boolean {
  const { groups, me } = useAppStore.getState();
  const shown = groups[groupId];
  if (!isAcceptedMember(shown?.members, me?.id)) return true;
  const { ledgerVersion } = metadata.group;
  if (ledgerVersion < shown.group.ledgerVersion || readyMetadataDigest(groupId) === digest) return true;
  if (!moneyCaughtUp(groupId, ledgerVersion)) return false;
  const answeredLater = (readyMetadata.get(groupId)?.sentAt ?? 0) > sentAt;
  return answeredLater || (shown.group !== snapshot.group && !sameGroupMetadata(shown, snapshot));
}

/** Waits for the group's reads under way instead of asking again: this answer may be the only one left to publish. */
export async function readGroupFrom(requested: string, prefetched: PrefetchedGroupRead): Promise<void> {
  const groupId = requested.toLowerCase();
  const key = groupReadKey(groupId);
  const session = currentSession();
  for (let older = inFlightRead(key); older !== undefined; older = inFlightRead(key)) {
    await older.catch(() => undefined);
    if (!session.isCurrent()) return;
  }
  if (bringsNothing(groupId, prefetched)) return;
  await coalescedRead(key, () => readLedgerProjection(groupId, prefetched));
}

export function readyMetadataDigest(groupId: string): string | null {
  const entry = readyMetadata.get(groupId);
  if (!entry?.session.isCurrent() || entry.digest === null) return null;
  const { groups, ledgerRead } = useAppStore.getState();
  const group = groups[groupId];
  const read = ledgerRead[groupId];
  if (read?.kind !== "ready" || read.pending === true || lockedChat(group?.lastMessage)
    || !sameGroupMetadata(group, entry.digest.snapshot)) {
    return null;
  }
  return entry.digest.value;
}

/**
 * Whether the money shown was read as ready no earlier than the group's metadata, which a bootstrap can move ahead, and
 * no earlier than `answeredVersion`.
 */
export function moneyCaughtUp(groupId: string, answeredVersion = 0): boolean {
  const read = readyMetadata.get(groupId);
  const { groups, ledgerRead } = useAppStore.getState();
  const shown = groups[groupId];
  const money = ledgerRead[groupId];
  return read !== undefined && read.session.isCurrent() && shown !== undefined && money?.kind === "ready"
    && Math.max(shown.group.ledgerVersion, answeredVersion) <= Math.max(money.lastSeq, read.ledgerVersion);
}

/** What the group shows now, with the archive flag, dm state, and overview its last ready read reported. */
function shownMetadata(shown: GroupSnapshot, read: OpenedGroupMetadata): OpenedGroupMetadata {
  return {
    group: shown.group, dmCounterparty: shown.dmCounterparty, dmState: read.dmState, members: shown.members, lastEventId: shown.lastEventId,
    unreadCount: shown.unreadCount, lastMessage: shown.lastMessage, lastActivityAt: shown.lastActivityAt,
    financialHistorySharedAt: shown.financialHistorySharedAt, archivedAt: read.archivedAt,
    formerMembers: departedMembersOf(shown), overview: read.overview,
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
  const view = await readyView({ groupId, ledger, viewerId });
  if (overlayPublishes.get(groupId) !== ticket || !session.isCurrent()) return;
  publishReady(shownMetadata(shown, read.meta), view, { kind: "ready", lastSeq: ledger.lastSeq });
}

export async function drainGroups(queue: string[], run: (groupId: string) => Promise<void>): Promise<void> {
  const drain = async (): Promise<void> => {
    for (let groupId = queue.shift(); groupId !== undefined; groupId = queue.shift()) {
      await run(groupId);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISIBLE_SYNC_CONCURRENCY, queue.length) }, drain));
}
