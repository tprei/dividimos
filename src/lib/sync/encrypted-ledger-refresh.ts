import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { expenseSummariesOf } from "@/lib/ledger/facts/projection";
import type { ContentV1 } from "@/lib/ledger/facts/types";
import { groupReadKey, useAppStore } from "@/stores/app-store";
import type { GroupLedgerMetadata, GroupMember, LedgerReadStatus } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync } from "./keys";
import { deleteGroupLedger, loadContents, type CachedGroupLedger } from "./ledger-cache";
import { projectGroup, RECENT_EXPENSES, type GroupProjection } from "./ledger-projection";
import { loadContentVersions, syncGroupLedger } from "./ledger-read";
import { beginRead, coalescedRead, trackedRead } from "./read-attempt";

const VISIBLE_SYNC_CONCURRENCY = 4;

type ReadyStatus = Extract<LedgerReadStatus, { kind: "ready" }>;
type LockedStatus = Extract<LedgerReadStatus, { kind: "locked" }>;

type GroupLedgerRead =
  | { kind: "invited"; meta: GroupLedgerMetadata }
  | { kind: "locked"; meta: GroupLedgerMetadata; status: LockedStatus }
  | { kind: "ready"; status: ReadyStatus; projection: GroupProjection };

function acceptedIn(members: readonly GroupMember[] | undefined, viewerId: string): boolean {
  return members?.some((member) => member.userId === viewerId && member.status === "accepted") ?? false;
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

async function recentContents(input: {
  groupId: string;
  state: GroupLedgerState;
  viewerId: string;
}): Promise<Map<string, Map<number, ContentV1>>> {
  const heads = expenseSummariesOf({ state: input.state, contents: new Map(), viewerId: input.viewerId })
    .slice(0, RECENT_EXPENSES);
  const contents = await loadContents(heads.map(({ id }) => id));
  const missing = heads
    .filter(({ id, versionNo }) => contents.get(id)?.has(versionNo) !== true)
    .map(({ id, versionNo }) => ({ expenseId: id, versionNo }));
  if (missing.length === 0) return contents;
  for (const row of await loadContentVersions(input.groupId, missing)) {
    const versions = contents.get(row.expenseId) ?? new Map<number, ContentV1>();
    versions.set(row.versionNo, row.content);
    contents.set(row.expenseId, versions);
  }
  return contents;
}

async function readGroupLedger(groupId: string): Promise<GroupLedgerRead> {
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined) throw new LedgerError("unauthenticated");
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
  const contents = await recentContents({ groupId, state: ledger.state, viewerId });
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
  try {
    await trackedRead(key, attempt, () => readGroupLedger(groupId), publishGroupLedger);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "not_a_member") {
      useAppStore.getState().removeGroup(groupId);
      await deleteGroupLedger(groupId);
    } else {
      publishStatus(groupId, { kind: "error", code: error instanceof LedgerError ? error.code : "unknown" });
    }
    throw error;
  }
}

/**
 * Metadata and an accepted member's ledger, read side by side; invited
 * groups publish metadata only and are never shown as an empty balance.
 */
export function refreshLedgerProjection(groupId: string): Promise<void> {
  return coalescedRead(groupReadKey(groupId), () => readLedgerProjection(groupId));
}

/** The complete fold a financial action may build on; never a locked or partial one. */
export async function requireReadyLedger(groupId: string): Promise<GroupLedgerState> {
  const auth = getAuthGeneration();
  const ledger = await syncGroupLedger(groupId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const status = await ledgerStatus(groupId, ledger);
  if (status.kind !== "ready") throw new LedgerError("group_locked");
  return ledger.state;
}

/** After the shared key sync, refreshes accepted groups newest first, a few at a time. */
export async function syncVisibleLedgers(): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  const { me, groupOrder, groups } = useAppStore.getState();
  if (me === null || getAuthGeneration() !== auth) return;
  const queue = groupOrder.filter((groupId) => acceptedIn(groups[groupId]?.members, me.id));
  const drain = async (): Promise<void> => {
    for (let groupId = queue.shift(); groupId !== undefined; groupId = queue.shift()) {
      if (getAuthGeneration() !== auth) return;
      // Each failure is already published as that group's read status.
      await refreshLedgerProjection(groupId).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISIBLE_SYNC_CONCURRENCY, queue.length) }, drain));
}
