import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { sameGroupMetadata } from "@/groups/domain/group-snapshot";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import {
  drainGroups,
  readyMetadataDigest,
  refreshLedgerProjection,
  refreshLedgerProjectionFrom,
  type PrefetchedGroupRead,
} from "@/groups/application/load-group";
import { lockedReadsOf } from "@/conversations/application/refresh-locked-groups";
import { knownCurrentEpoch, requestKeyringSync } from "@/keys/application/load-group-keys";
import { ledgerCursor, loadGroupLedger } from "@/ledger/infrastructure/ledger-cache";
import { factAuthor, type AuthorKeyRef } from "@/ledger/infrastructure/open-fact";
import { decodeLedgerPortfolio, type PortfolioGroup, type PortfolioKnownGroup } from "@/conversations/infrastructure/all-groups-wire";
import { resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { acceptedIn } from "@/groups/domain/membership";
import { coalescedRead, currentReadAttempt, readAttemptsNow } from "@/store/read-status";

const PORTFOLIO_FACT_LIMIT = 100;
const PORTFOLIO_READ_KEY = "ledgerPortfolio";

type PortfolioRun = { auth: number; sentAt: number | null };

let portfolioRequestsSent = 0;
let runInFlight: { run: PortfolioRun; done: Promise<void> } | null = null;
let lastAnswered: { auth: number; sentAt: number } | null = null;

export function portfolioAuthors(groups: readonly PortfolioGroup[]): AuthorKeyRef[] {
  const authors: AuthorKeyRef[] = [];
  for (const { change } of groups) {
    if (change === null) continue;
    for (const fact of change.ledger.facts) {
      if (fact.kind === "expense_version") {
        const { authorId, authorGeneration } = fact.wire;
        authors.push({ authorId, authorGeneration });
      } else {
        const author = factAuthor(fact);
        if (author !== null) authors.push(author);
      }
    }
    const message = change.metadata.lastMessage;
    if (message !== null && !message.erased) {
      authors.push({ authorId: message.senderId, authorGeneration: message.senderGeneration });
    }
  }
  return authors;
}

async function readPortfolio(run: PortfolioRun): Promise<void> {
  const auth = getAuthGeneration();
  const { me, groups: groupsAtStart } = useAppStore.getState();
  const viewerId = me?.id;
  if (viewerId === undefined) return;
  const groupIds = acceptedGroupIds(viewerId);
  if (groupIds.length === 0) return;
  const perGroupAtStart = readAttemptsNow();
  const known = await Promise.all(groupIds.map(async (groupId): Promise<PortfolioKnownGroup> => ({
    groupId,
    afterSeq: ledgerCursor(await loadGroupLedger(groupId)),
    digest: readyMetadataDigest(groupId),
  })));
  if (getAuthGeneration() !== auth) return;
  const sentAt = ++portfolioRequestsSent;
  run.sentAt = sentAt;
  const answer = await rpc("get_ledger_portfolio_since", {
    p_known: known,
    p_fact_limit: PORTFOLIO_FACT_LIMIT,
    p_chat_version: 1,
  }, decodeLedgerPortfolio);
  if (getAuthGeneration() !== auth) return;
  if (answer.firstIssue !== undefined) {
    console.warn("[ledger-portfolio] ignored malformed group entries", answer.firstIssue);
  }

  const answered = new Map<string, PortfolioGroup>();
  for (const group of answer.groups) answered.set(group.groupId, group);
  const changed: PortfolioGroup[] = [];
  const needsGroupRead: string[] = [];
  const prefetched = new Map<string, PrefetchedGroupRead>();
  const { groups } = useAppStore.getState();
  for (const { groupId, afterSeq } of known) {
    const snapshot = groups[groupId];
    if (!acceptedIn(snapshot?.members, viewerId) || !sameGroupMetadata(snapshot, groupsAtStart[groupId])) continue;
    const entry = answered.get(groupId);
    if (entry === undefined) {
      needsGroupRead.push(groupId);
      continue;
    }
    const { change, digest } = entry;
    const key = groupReadKey(groupId);
    if (change === null || currentReadAttempt(key) !== perGroupAtStart.get(key)) continue;
    changed.push(entry);
    prefetched.set(groupId, {
      snapshot,
      digest,
      metadata: change.metadata,
      ledger: { afterSeq, page: change.ledger },
      contents: change.contents,
    });
  }

  if (changed.some(({ groupId, currentEpoch }) => knownCurrentEpoch(groupId) !== currentEpoch)) {
    await requestKeyringSync();
    if (getAuthGeneration() !== auth) return;
  }
  if (changed.length > 0) {
    await resolveAuthorKeys(portfolioAuthors(changed));
    if (getAuthGeneration() !== auth) return;
  }
  await drainGroups([...prefetched.keys(), ...needsGroupRead], async (groupId) => {
    if (getAuthGeneration() !== auth || !sameGroupMetadata(useAppStore.getState().groups[groupId], groupsAtStart[groupId])) {
      return;
    }
    const group = prefetched.get(groupId);
    if (group === undefined) {
      await refreshLedgerProjection(groupId).catch(() => undefined);
    } else {
      const key = groupReadKey(groupId);
      if (currentReadAttempt(key) !== perGroupAtStart.get(key)) return;
      await refreshLedgerProjectionFrom(groupId, group).catch(() => undefined);
    }
  });
  if (getAuthGeneration() === auth) lastAnswered = { auth, sentAt };
}

/** How many portfolio requests have left so far; a request that leaves later counts above it. */
export function portfolioRequestMark(): number {
  return portfolioRequestsSent;
}

function runPortfolio(): Promise<void> {
  const run: PortfolioRun = { auth: getAuthGeneration(), sentAt: null };
  const done = readPortfolio(run).finally(() => {
    if (runInFlight?.run === run) runInFlight = null;
  });
  runInFlight = { run, done };
  return done;
}

export function syncLedgerPortfolio(): Promise<void> {
  return coalescedRead(PORTFOLIO_READ_KEY, runPortfolio);
}

/** Settles once a read whose request left after `mark` has answered, reusing one in flight or done before sending one. */
function portfolioReadAfter(mark: number): Promise<void> {
  const auth = getAuthGeneration();
  if (lastAnswered !== null && lastAnswered.auth === auth && lastAnswered.sentAt > mark) return Promise.resolve();
  const current = runInFlight;
  // A run that has not sent yet sends after `mark`.
  if (current !== null && current.run.auth === auth && (current.run.sentAt === null || current.run.sentAt > mark)) {
    return current.done;
  }
  return syncLedgerPortfolio();
}

/**
 * Keys first, then the portfolio. `unchangedSince` is the portfolio request mark taken as a bootstrap request left,
 * passed only when applying that bootstrap changed no group's metadata: a portfolio read sent after it saw the same
 * server state or newer, so it answers here too. `null` always reads.
 */
export async function syncVisibleLedgers(unchangedSince: number | null): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  if (getAuthGeneration() !== auth) return;
  if (unchangedSince === null) {
    await syncLedgerPortfolio();
    return;
  }
  try {
    await portfolioReadAfter(unchangedSince);
  } catch {
    // A failed read answered for nothing.
    if (getAuthGeneration() !== auth) return;
    await syncLedgerPortfolio();
  }
  const viewerId = useAppStore.getState().me?.id;
  if (getAuthGeneration() !== auth || viewerId === undefined) return;
  // The reused read may have opened a group before these keys arrived.
  if (acceptedGroupIds(viewerId).some((groupId) => lockedReadsOf(groupId).projection)) await syncLedgerPortfolio();
}
