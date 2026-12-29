import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { sameGroupMetadata } from "@/groups/domain/group-snapshot";
import { rpc } from "@/shared/backend/rpc";
import {
  drainGroups,
  moneyCaughtUp,
  publishReadFailure,
  readyMetadataDigest,
  readGroup,
  readGroupFrom,
  type PrefetchedGroupRead,
} from "@/groups/application/read-group";
import { lockedReadsOf } from "@/conversations/application/load-locked-groups";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { ledgerCursor, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { factAuthor, type AuthorKeyRef } from "@/ledger/infrastructure/open-fact";
import {
  decodeAllGroups,
  type AllGroupsEntry,
  type KnownGroup,
} from "@/conversations/infrastructure/all-groups-wire";
import { resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { isAcceptedMember } from "@/groups/domain/membership";
import { coalescedRead, currentReadAttempt, readAttemptsNow, readInFlight } from "@/store/read-status";
import { currentSession, type Session } from "@/shared/backend/session";

const PORTFOLIO_FACT_LIMIT = 100;
const PORTFOLIO_READ_KEY = "ledgerPortfolio";

type AllGroupsRun = { session: Session; sentAt: number | null };

let portfolioRequestsSent = 0;
let runInFlight: { run: AllGroupsRun; done: Promise<void> } | null = null;
let lastAnswered: { session: Session; sentAt: number } | null = null;

export function allGroupsAuthors(groups: readonly AllGroupsEntry[]): AuthorKeyRef[] {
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

async function readAllGroups(run: AllGroupsRun): Promise<void> {
  const session = currentSession();
  const { me, groups: groupsAtStart } = useAppStore.getState();
  const viewerId = me?.id;
  if (viewerId === undefined) return;
  const groupIds = acceptedGroupIds(viewerId);
  if (groupIds.length === 0) return;
  const perGroupAtStart = readAttemptsNow();
  const known = await Promise.all(groupIds.map(async (groupId): Promise<KnownGroup> => ({
    groupId,
    afterSeq: ledgerCursor(await readCachedLedger(groupId)),
    digest: readyMetadataDigest(groupId),
  })));
  if (!session.isCurrent()) return;
  const sentAt = ++portfolioRequestsSent;
  run.sentAt = sentAt;
  const answer = await rpc("get_ledger_portfolio_since", {
    p_known: known,
    p_fact_limit: PORTFOLIO_FACT_LIMIT,
    p_chat_version: 1,
    p_fact_version: 2,
  }, decodeAllGroups);
  if (!session.isCurrent()) return;
  if (answer.firstIssue !== undefined) {
    console.warn("[ledger-portfolio] ignored malformed group entries", answer.firstIssue);
  }

  const answered = new Map<string, AllGroupsEntry>();
  for (const group of answer.groups) answered.set(group.groupId, group);
  const changed: AllGroupsEntry[] = [];
  const needsGroupRead: string[] = [];
  const prefetched = new Map<string, PrefetchedGroupRead>();
  const { groups } = useAppStore.getState();
  for (const { groupId, afterSeq } of known) {
    const snapshot = groups[groupId];
    if (!isAcceptedMember(snapshot?.members, viewerId) || !sameGroupMetadata(snapshot, groupsAtStart[groupId])) continue;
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
    await requestGroupKeys();
    if (!session.isCurrent()) return;
  }
  if (changed.length > 0) {
    await resolveAuthorKeys(allGroupsAuthors(changed));
    if (!session.isCurrent()) return;
  }
  await drainGroups([...prefetched.keys(), ...needsGroupRead], async (groupId) => {
    if (!session.isCurrent() || !sameGroupMetadata(useAppStore.getState().groups[groupId], groupsAtStart[groupId])) {
      return;
    }
    const group = prefetched.get(groupId);
    if (group === undefined) {
      await readGroup(groupId).catch(() => undefined);
    } else {
      const key = groupReadKey(groupId);
      if (currentReadAttempt(key) !== perGroupAtStart.get(key)) return;
      await readGroupFrom(groupId, group).catch(() => undefined);
    }
  });
  if (session.isCurrent()) lastAnswered = { session, sentAt };
}

/** How many portfolio requests have left so far; a request that leaves later counts above it. */
export function allGroupsRequestMark(): number {
  return portfolioRequestsSent;
}

function runAllGroups(): Promise<void> {
  const run: AllGroupsRun = { session: currentSession(), sentAt: null };
  const done = readAllGroups(run).finally(() => {
    if (runInFlight?.run === run) runInFlight = null;
  });
  runInFlight = { run, done };
  return done;
}

export function loadAllGroups(): Promise<void> {
  return coalescedRead(PORTFOLIO_READ_KEY, runAllGroups);
}

export async function catchUpGroup(groupId: string): Promise<void> {
  const session = currentSession();
  const allGroups = loadAllGroups();
  if (readInFlight(groupReadKey(groupId))) {
    await Promise.allSettled([allGroups, readGroup(groupId)]);
    return;
  }
  try {
    await allGroups;
  } catch (error) {
    if (session.isCurrent()) publishReadFailure(groupId, error);
  }
}

/** Settles once a read whose request left after `mark` has answered, reusing one in flight or done before sending one. */
function portfolioReadAfter(mark: number): Promise<void> {
  const session = currentSession();
  if (lastAnswered !== null && lastAnswered.session === session && lastAnswered.sentAt > mark) return Promise.resolve();
  const current = runInFlight;
  // A run that has not sent yet sends after `mark`.
  if (current !== null && current.run.session === session && (current.run.sentAt === null || current.run.sentAt > mark)) {
    return current.done;
  }
  return loadAllGroups();
}

async function readVisibleGroups(session: Session, unchangedSince: number | null): Promise<void> {
  await requestGroupKeys();
  if (!session.isCurrent()) return;
  if (unchangedSince === null) {
    await loadAllGroups();
    return;
  }
  try {
    await portfolioReadAfter(unchangedSince);
  } catch {
    // A failed read answered for nothing.
    if (!session.isCurrent()) return;
    await loadAllGroups();
  }
  const viewerId = useAppStore.getState().me?.id;
  if (!session.isCurrent() || viewerId === undefined) return;
  // The reused read may have opened a group before these keys arrived.
  if (acceptedGroupIds(viewerId).some((groupId) => lockedReadsOf(groupId).projection)) await loadAllGroups();
}

function publishMissedMoney(error: unknown): void {
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined) return;
  for (const groupId of acceptedGroupIds(viewerId)) {
    if (useAppStore.getState().ledgerRead[groupId]?.kind === "locked" || moneyCaughtUp(groupId)) continue;
    if (readInFlight(groupReadKey(groupId))) void readGroup(groupId).catch(() => undefined);
    else publishReadFailure(groupId, error);
  }
}

/**
 * Keys first, then the portfolio. `unchangedSince` is the portfolio request mark taken as a bootstrap request left,
 * passed only when applying that bootstrap changed no group's metadata: a portfolio read sent after it saw the same
 * server state or newer, so it answers here too. `null` always reads. A failed read shows on each group whose money it
 * left behind, so a balance the bootstrap already outdated never passes for confirmed.
 */
export async function loadVisibleGroups(unchangedSince: number | null): Promise<void> {
  const session = currentSession();
  try {
    await readVisibleGroups(session, unchangedSince);
  } catch (error) {
    if (session.isCurrent()) publishMissedMoney(error);
  }
}
