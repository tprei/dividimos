import { groupReadKey, useAppStore } from "@/stores/app-store";
import { sameGroupMetadata } from "@/stores/app-store-merge";
import { getAuthGeneration, rpc } from "./client";
import {
  drainGroups, readyMetadataDigest, refreshLedgerProjection, refreshLedgerProjectionFrom, type PrefetchedGroupRead,
} from "./encrypted-ledger-refresh";
import { knownCurrentEpoch, requestKeyringSync } from "./keyring";
import { ledgerCursor, loadGroupLedger } from "./ledger-cache";
import { factAuthor, type AuthorKeyRef } from "./ledger-open";
import { decodeLedgerPortfolio, type PortfolioGroup, type PortfolioKnownGroup } from "./ledger-portfolio-wire";
import { resolveAuthorKeys } from "./ledger-read";
import { acceptedGroupIds, acceptedIn } from "./ledger-read-context";
import { coalescedRead, currentReadAttempt, readAttemptsNow } from "./read-attempt";

const PORTFOLIO_FACT_LIMIT = 100;
const PORTFOLIO_READ_KEY = "ledgerPortfolio";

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

async function readPortfolio(): Promise<void> {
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
}

export function syncLedgerPortfolio(): Promise<void> {
  return coalescedRead(PORTFOLIO_READ_KEY, readPortfolio);
}

export async function syncVisibleLedgers(): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  if (getAuthGeneration() !== auth) return;
  await syncLedgerPortfolio();
}
