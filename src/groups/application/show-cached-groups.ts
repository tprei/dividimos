import { metadataOfSnapshot } from "@/groups/domain/group-snapshot";
import { projectGroup, RECENT_EXPENSES, type GroupProjection } from "@/groups/domain/group-view";
import { isAcceptedMember } from "@/groups/domain/membership";
import { expenseSummariesOf, type ContentVersions } from "@/ledger/domain/ledger-views";
import { readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { getSupabase } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { currentReadAttempt } from "@/store/read-status";
import { drainGroups } from "./read-group";

/**
 * Paints each accepted group from its cached confirmed fold as a stale read before any network read answers, so money
 * shows as loading until a read confirms it. Pending facts stay out, and a group a read already published is left alone.
 */
export async function showCachedGroups(): Promise<void> {
  const session = currentSession();
  const sessionViewerId = await getSupabase().auth.getSession().then(
    ({ data }) => data.session?.user.id,
    () => undefined,
  );
  const { groupOrder, groups, ledgerRead, lastBootstrappedAccountId, me } = useAppStore.getState();
  const viewerId = me?.id;
  if (
    !session.isCurrent() || viewerId === undefined || lastBootstrappedAccountId !== viewerId ||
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
