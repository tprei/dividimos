import { decodeLedgerConversation, decodeLedgerEvents } from "@/lib/ledger/decode";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { expenseSummariesOf, type ContentVersions } from "@/lib/ledger/facts/projection";
import type { ContentV1 } from "@/lib/ledger/facts/types";
import { conversationReadKey, groupReadKey, useAppStore } from "@/stores/app-store";
import type {
  Conversation, GroupEvent, GroupLedgerMetadata, GroupMember, LedgerEvent, LedgerReadStatus,
} from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync } from "./keys";
import { deleteGroupLedger, loadContents, type CachedGroupLedger } from "./ledger-cache";
import { projectGroup, RECENT_EXPENSES, storeEventOf, type GroupProjection } from "./ledger-projection";
import { loadContentVersions, syncGroupLedger, type ExpenseVersionRef } from "./ledger-read";
import { ACTIVITY_READ_KEY, beginRead, coalescedRead, trackedRead } from "./read-attempt";
import { conversationArgs, publishConversation, type ConversationPageCursors } from "./refresh";

const VISIBLE_SYNC_CONCURRENCY = 4;
const EVENT_PAGE_SIZE = 50;

type ReadyStatus = Extract<LedgerReadStatus, { kind: "ready" }>;
type LockedStatus = Extract<LedgerReadStatus, { kind: "locked" }>;

type GroupLedgerRead =
  | { kind: "invited"; meta: GroupLedgerMetadata }
  | { kind: "locked"; meta: GroupLedgerMetadata; status: LockedStatus }
  | { kind: "ready"; status: ReadyStatus; projection: GroupProjection };

function currentViewerId(): string {
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined) throw new LedgerError("unauthenticated");
  return viewerId;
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
  const contents = await loadContents(refs.map(({ expenseId }) => expenseId));
  const missing = refs.filter(({ expenseId, versionNo }) => contents.get(expenseId)?.has(versionNo) !== true);
  if (missing.length === 0) return contents;
  for (const row of await loadContentVersions(groupId, missing)) {
    const versions = contents.get(row.expenseId) ?? new Map<number, ContentV1>();
    versions.set(row.versionNo, row.content);
    contents.set(row.expenseId, versions);
  }
  return contents;
}

async function readGroupLedger(groupId: string): Promise<GroupLedgerRead> {
  const viewerId = currentViewerId();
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
  const heads = expenseSummariesOf({ state: ledger.state, contents: new Map(), viewerId })
    .slice(0, RECENT_EXPENSES)
    .map(({ id, versionNo }) => ({ expenseId: id, versionNo }));
  const contents = await contentsFor(groupId, heads);
  return { kind: "ready", status, projection: projectGroup({ meta, ledger, contents, viewerId }) };
}

function publishStatus(groupId: string, status: LedgerReadStatus): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (snapshot !== undefined) useAppStore.getState().applyLedgerProjection({ snapshot, status, health: {} });
}

function publishGroupLedger(read: GroupLedgerRead): void {
  if (read.kind === "ready") {
    useAppStore.getState().applyLedgerProjection({ ...read.projection, status: read.status });
    return;
  }
  useAppStore.getState().applyLedgerMetadata([read.meta]);
  if (read.kind === "locked") publishStatus(read.meta.group.id, read.status);
}

async function readLedgerProjection(groupId: string): Promise<void> {
  const key = groupReadKey(groupId);
  const attempt = beginRead(key);
  const previousEventId = useAppStore.getState().groups[groupId]?.lastEventId ?? null;
  let read: GroupLedgerRead | null;
  try {
    read = await trackedRead(key, attempt, () => readGroupLedger(groupId), publishGroupLedger);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "not_a_member") {
      useAppStore.getState().removeGroup(groupId);
      await deleteGroupLedger(groupId);
    } else {
      publishStatus(groupId, { kind: "error", code: error instanceof LedgerError ? error.code : "unknown" });
    }
    throw error;
  }
  if (read === null) return;
  const state = useAppStore.getState();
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

/** After the shared key sync, refreshes accepted groups newest first, a few at a time. */
export async function syncVisibleLedgers(): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined || getAuthGeneration() !== auth) return;
  const queue = acceptedGroupIds(viewerId);
  const drain = async (): Promise<void> => {
    for (let groupId = queue.shift(); groupId !== undefined; groupId = queue.shift()) {
      if (getAuthGeneration() !== auth) return;
      // Each failure is already published as that group's read status.
      await refreshLedgerProjection(groupId).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISIBLE_SYNC_CONCURRENCY, queue.length) }, drain));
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
  const viewerId = currentViewerId();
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
