import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { sameGroupMetadata, sameMetadataValue } from "@/groups/domain/group-snapshot";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { rpc } from "@/shared/backend/rpc";
import {
  drainGroups,
  hearGroupVersion,
  moneyCaughtUp,
  publishReadFailure,
  readyMetadataDigest,
  readGroup,
  readGroupFrom,
  type PrefetchedGroupRead,
} from "@/groups/application/read-group";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { settleAccountKeys } from "@/keys/application/unlock-account";
import { ledgerCursor, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { FACT_VERSION } from "@/ledger/infrastructure/ledger-wire";
import { factAuthor, type AuthorKeyRef } from "@/ledger/infrastructure/open-fact";
import {
  decodeAllGroups,
  type AllGroups,
  type AllGroupsEntry,
  type KnownGroup,
} from "@/conversations/infrastructure/all-groups-wire";
import { resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember } from "@/groups/domain/membership";
import { lockedChat } from "@/groups/domain/message";
import { coalescedRead, currentReadAttempt, readAttemptsNow, readInFlight } from "@/store/read-status";
import { currentSession, type Session } from "@/shared/backend/session";

const PORTFOLIO_FACT_LIMIT = 100;
const PORTFOLIO_READ_KEY = "ledgerPortfolio";

type AllGroupsRun = { session: Session; sentAt: number | null };
type AllGroupsAsk = { sentAt: number; known: KnownGroup[]; answer: Promise<AllGroups> };

/** The reads that leave together with a bootstrap request instead of after its answer. */
export type EarlyReads = { keys: Promise<void>; ask: Promise<AllGroupsAsk | null> };
/** Those reads, with the groups as the bootstrap answered them and as the store showed them right after. */
type BootstrapReads = EarlyReads & {
  sealed: readonly SealedGroupLedgerMetadata[];
  shown: Readonly<Record<string, GroupSnapshot>>;
};

let portfolioRequestsSent = 0;
const loadsBySession = new WeakMap<Session, { underWay: number; leftBehind: Set<string> }>();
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

async function readAllGroups(run: AllGroupsRun, early: AllGroupsAsk | null): Promise<void> {
  const session = currentSession();
  const { me, groups: groupsAtStart } = useAppStore.getState();
  const viewerId = me?.id;
  if (viewerId === undefined) return;
  const groupIds = acceptedGroupIds(viewerId);
  if (groupIds.length === 0) return;
  const perGroupAtStart = readAttemptsNow();
  const ask = early ?? (await askAllGroups(session, groupIds));
  if (ask === null) return;
  const { known, sentAt } = ask;
  run.sentAt = sentAt;
  const answer = await ask.answer;
  if (!session.isCurrent()) return;
  if (answer.firstIssue !== undefined) {
    console.warn("[ledger-portfolio] ignored malformed group entries", answer.firstIssue);
  }

  hearAnswer(session, answer);
  const answered = new Map<string, AllGroupsEntry>();
  for (const group of answer.groups) answered.set(group.groupId, group);
  const changed: AllGroupsEntry[] = [];
  const needsGroupRead: string[] = [];
  const prefetched = new Map<string, PrefetchedGroupRead>();
  const { groups, ledgerRead } = useAppStore.getState();
  for (const { groupId, afterSeq } of known) {
    const snapshot = groups[groupId];
    if (!isAcceptedMember(snapshot?.members, viewerId)) continue;
    const key = groupReadKey(groupId);
    const sameDetails = sameGroupMetadata(snapshot, groupsAtStart[groupId]);
    const entry = answered.get(groupId);
    const change = entry?.change ?? null;
    if (
      entry === undefined ||
      change === null ||
      !sameDetails ||
      currentReadAttempt(key) !== perGroupAtStart.get(key)
    ) {
      const failedMeanwhile = ledgerRead[groupId]?.kind === "error" && !readInFlight(key);
      if (failedMeanwhile || (entry === undefined && sameDetails)) needsGroupRead.push(groupId);
      continue;
    }
    changed.push(entry);
    prefetched.set(groupId, {
      snapshot,
      digest: entry.digest,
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
    const shown = useAppStore.getState().groups[groupId];
    if (!session.isCurrent() || shown === undefined) return;
    const group = prefetched.get(groupId);
    if (group === undefined) {
      await readGroup(groupId).catch(() => undefined);
      return;
    }
    const key = groupReadKey(groupId);
    if (!sameGroupMetadata(shown, groupsAtStart[groupId]) || currentReadAttempt(key) !== perGroupAtStart.get(key))
      return;
    await readGroupFrom(groupId, group).catch(() => undefined);
  });
  if (!session.isCurrent()) return;
  lastAnswered = { session, sentAt };
  for (const { groupId } of known) {
    if (!moneyCaughtUp(groupId)) loadsBySession.get(session)?.leftBehind.add(groupId);
  }
}

/**
 * Remembers the versions an answer brought before anything can drop it. A group shown as confirmed on an older one is
 * read by itself when the loads under way end without bringing it.
 */
function hearAnswer(session: Session, { groups }: AllGroups): void {
  const { ledgerRead } = useAppStore.getState();
  const leftBehind = loadsBySession.get(session)?.leftBehind;
  for (const { groupId, change } of groups) {
    if (change === null) continue;
    hearGroupVersion(groupId, change.metadata.group.ledgerVersion);
    if (ledgerRead[groupId]?.kind === "ready") leftBehind?.add(groupId);
  }
}

async function withoutLeavingGroupsBehind(load: Promise<void>): Promise<void> {
  const session = currentSession();
  const loads = loadsBySession.get(session) ?? { underWay: 0, leftBehind: new Set<string>() };
  loadsBySession.set(session, loads);
  loads.underWay += 1;
  try {
    await load;
  } finally {
    loads.underWay -= 1;
    if (loads.underWay === 0 && session.isCurrent()) readGroupsLeftBehind(loads.leftBehind);
  }
}

function readGroupsLeftBehind(leftBehind: Set<string>): void {
  const { me, ledgerRead } = useAppStore.getState();
  if (me === null) return;
  const groupIds = acceptedGroupIds(me.id).filter((groupId) => leftBehind.has(groupId));
  leftBehind.clear();
  for (const groupId of groupIds) {
    const kind = ledgerRead[groupId]?.kind;
    if (kind === "locked" || kind === "error" || moneyCaughtUp(groupId) || readInFlight(groupReadKey(groupId)))
      continue;
    void readGroup(groupId).catch(() => undefined);
  }
}

/** Reads a group its own read left behind, after the loads under way, which may still bring it. */
export function readLeftBehindGroup(groupId: string): void {
  const loads = loadsBySession.get(currentSession());
  if (loads !== undefined && loads.underWay > 0) loads.leftBehind.add(groupId);
  else readGroupsLeftBehind(new Set([groupId]));
}

async function askAllGroups(session: Session, groupIds: readonly string[]): Promise<AllGroupsAsk | null> {
  const known = await Promise.all(
    groupIds.map(async (groupId): Promise<KnownGroup> => ({
      groupId,
      afterSeq: ledgerCursor(await readCachedLedger(groupId)),
      digest: readyMetadataDigest(groupId),
    })),
  );
  if (!session.isCurrent()) return null;
  const sentAt = ++portfolioRequestsSent;
  const answer = rpc(
    "get_ledger_portfolio_since",
    {
      p_known: known,
      p_fact_limit: PORTFOLIO_FACT_LIMIT,
      p_chat_version: 1,
      p_fact_version: FACT_VERSION,
    },
    decodeAllGroups,
  );
  return { sentAt, known, answer };
}

/** How many portfolio requests have left so far; a request that leaves later counts above it. */
export function allGroupsRequestMark(): number {
  return portfolioRequestsSent;
}

function runAllGroups(early: AllGroupsAsk | null): Promise<void> {
  const run: AllGroupsRun = { session: currentSession(), sentAt: null };
  const done = withoutLeavingGroupsBehind(readAllGroups(run, early)).finally(() => {
    if (runInFlight?.run === run) runInFlight = null;
  });
  runInFlight = { run, done };
  return done;
}

export function loadAllGroups(): Promise<void> {
  return coalescedRead(PORTFOLIO_READ_KEY, () => runAllGroups(null));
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
  if (
    current !== null &&
    current.run.session === session &&
    (current.run.sentAt === null || current.run.sentAt > mark)
  ) {
    return current.done;
  }
  return loadAllGroups();
}

/** Call as a bootstrap request leaves. Groups are left out while another read of them is under way. */
export function startEarlyReads(): EarlyReads {
  const session = currentSession();
  const viewerId = useAppStore.getState().me?.id;
  const groupIds = viewerId === undefined || readInFlight(PORTFOLIO_READ_KEY) ? [] : acceptedGroupIds(viewerId);
  const ask = groupIds.length === 0 ? Promise.resolve(null) : askAllGroups(session, groupIds).catch(() => null);
  // Nothing waits for the answer until the bootstrap is in, and one that failed is asked for again then.
  void ask.then((sent) => sent?.answer).catch(() => undefined);
  return {
    keys: settleAccountKeys()
      .catch(() => undefined)
      .then(requestGroupKeys),
    ask,
  };
}

/**
 * Whether an early answer shows every accepted group exactly as the bootstrap did. Both left at the same time, so
 * nothing tells which one is newer about a group that changed between them.
 */
function agreesWithBootstrap(
  { known }: AllGroupsAsk,
  { groups: entries }: AllGroups,
  { sealed, shown }: Pick<BootstrapReads, "sealed" | "shown">,
): boolean {
  const { me, groups } = useAppStore.getState();
  const digests = new Map(known.map(({ groupId, digest }) => [groupId, digest]));
  const answered = new Map(entries.map((entry) => [entry.groupId, entry]));
  const bootstrapped = new Map(sealed.map((metadata) => [metadata.group.id, metadata]));
  return (
    me !== null &&
    acceptedGroupIds(me.id).every((groupId) => {
      const entry = answered.get(groupId);
      const digest = digests.get(groupId);
      if (entry === undefined || digest === undefined || !sameGroupMetadata(groups[groupId], shown[groupId]))
        return false;
      return entry.change === null
        ? readyMetadataDigest(groupId) === digest
        : sameMetadataValue(entry.change.metadata, bootstrapped.get(groupId));
    })
  );
}

async function usedEarlyAnswer(session: Session, early: BootstrapReads): Promise<boolean> {
  const ask = await early.ask;
  const answer = await ask?.answer.catch(() => null);
  if (!session.isCurrent() || !ask || !answer) return false;
  hearAnswer(session, answer);
  if (!agreesWithBootstrap(ask, answer, early)) return false;
  // Outside the coalesced reads: whoever asks for every group from here on gets a request that leaves after they ask.
  await runAllGroups(ask);
  return true;
}

async function readVisibleGroups(
  session: Session,
  unchangedSince: number | null,
  early: BootstrapReads | null,
): Promise<void> {
  await (early?.keys ?? requestGroupKeys());
  if (!session.isCurrent()) return;
  if (early !== null && (await usedEarlyAnswer(session, early))) return;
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

export function lockedReadsOf(groupId: string): { projection: boolean; conversation: boolean } {
  const { ledgerRead, groups, conversations } = useAppStore.getState();
  const read = ledgerRead[groupId];
  return {
    projection: read?.kind !== "ready" || read.pending === true || lockedChat(groups[groupId]?.lastMessage),
    conversation: conversations[groupId]?.messages.some(lockedChat) ?? false,
  };
}

function publishMissedMoney(error: unknown): void {
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined) return;
  const leftBehind = loadsBySession.get(currentSession())?.leftBehind;
  for (const groupId of acceptedGroupIds(viewerId)) {
    const isLocked = useAppStore.getState().ledgerRead[groupId]?.kind === "locked";
    if (isLocked || moneyCaughtUp(groupId) || leftBehind?.has(groupId)) continue;
    if (readInFlight(groupReadKey(groupId))) void readGroup(groupId).catch(() => undefined);
    else publishReadFailure(groupId, error);
  }
}

/** Reads every group. A failure shows on each one whose money it left behind. */
export async function loadMissingMoney(): Promise<void> {
  const session = currentSession();
  await withoutLeavingGroupsBehind(
    loadAllGroups().catch((error: unknown) => {
      if (session.isCurrent()) publishMissedMoney(error);
    }),
  );
}

/**
 * Keys first, then the portfolio. `unchangedSince` is the portfolio request mark taken as a bootstrap request left,
 * passed only when applying that bootstrap changed no group's metadata: a portfolio read sent after it saw the same
 * server state or newer, so it answers here too. `null` always reads. A failed read shows on each group whose money it
 * left behind, so a balance the bootstrap already outdated never passes for confirmed. An `early` answer replaces the
 * portfolio read while it agrees with the bootstrap on every group.
 */
export async function loadVisibleGroups(
  unchangedSince: number | null,
  early: BootstrapReads | null = null,
): Promise<void> {
  const session = currentSession();
  await withoutLeavingGroupsBehind(
    readVisibleGroups(session, unchangedSince, early).catch((error: unknown) => {
      if (session.isCurrent()) publishMissedMoney(error);
    }),
  );
}
