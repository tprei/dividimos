import { equalBytes, fromPgBytea } from "@/shared/kernel/bytes";
import { getVerificationPin, setVerificationPin } from "@/keys/infrastructure/key-pin-storage";
import {
  openExpenseContent,
  openExpenseMoney,
  verifyExpenseChain,
  unopenedExpenseVersion,
} from "@/ledger/infrastructure/fact-envelope";
import { applyFacts, emptyGroupLedgerState } from "@/ledger/domain/fold";
import type { ExpenseContent, DecryptedExpenseVersion, DecryptedFact } from "@/ledger/domain/facts";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { fetchDirectoryRows } from "@/keys/application/trusted-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { settleAccountKeys } from "@/keys/application/unlock-account";
import {
  FOLD_VERSION,
  deleteCachedLedger,
  ledgerCursor,
  readCachedEnvelopes,
  readCachedLedger,
  writeCachedContents,
  writeCachedLedger,
  type CachedContent,
  type CachedFact,
} from "@/ledger/infrastructure/ledger-cache";
import { type CachedGroupLedger } from "../domain/fold";
import { queueGroupSync, type GroupLedgerSync } from "./group-sync-queue";
import {
  factAuthor,
  factSeq,
  openLedgerFact,
  type AuthorKeyRef,
  type LedgerFactKeys,
} from "@/ledger/infrastructure/open-fact";
import {
  FACT_VERSION,
  decodeExpenseHistory,
  decodeGroupExpenseContents,
  decodeLedgerSince,
  toCachedFacts,
  toExpenseEnvelope,
  type GroupExpenseContentRow,
  type LedgerSincePage,
} from "@/ledger/infrastructure/ledger-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession, type Session } from "@/shared/backend/session";

const LEDGER_PAGE_LIMIT = 500;
const CONTENT_VERSIONS_LIMIT = 50;

export type ExpenseVersionRef = { expenseId: string; versionNo: number };

export type ExpenseHistory = {
  versions: DecryptedExpenseVersion[];
  contents: Map<number, ExpenseContent>;
  contentHashes: Map<number, Uint8Array>;
  chainValid: boolean;
};

const authorKeyCache = new Map<
  string,
  { ownerId: string; session: Session; identityPublicRaw: Uint8Array; listed: boolean }
>();

function authorCacheKey(author: AuthorKeyRef): string {
  return `${author.authorId}:${author.authorGeneration}`;
}

/**
 * The identity key behind each author's signatures. A key this device pinned answers without a request, unless
 * `listed` asks the directory too; an author whose pin the directory contradicts stays out of the answer.
 */
export async function resolveAuthorKeys(
  authors: readonly AuthorKeyRef[],
  { listed }: { listed: boolean } = { listed: false },
): Promise<Map<string, Uint8Array>> {
  const resolved = new Map<string, Uint8Array>();
  if (authors.length === 0) return resolved;
  const session = currentSession();
  await settleAccountKeys();
  if (!session.isCurrent()) return resolved;
  const ownerId = useKeyStore.getState().account?.userId ?? null;
  if (ownerId === null) return resolved;
  const missing = new Map<string, AuthorKeyRef>();
  for (const author of authors) {
    const cacheKey = authorCacheKey(author);
    const cached = authorKeyCache.get(cacheKey);
    if (
      cached !== undefined &&
      cached.session === session &&
      cached.ownerId === ownerId &&
      (cached.listed || !listed)
    ) {
      resolved.set(cacheKey, cached.identityPublicRaw);
      continue;
    }
    authorKeyCache.delete(cacheKey);
    const pin = listed ? null : await getVerificationPin(ownerId, author.authorId, author.authorGeneration);
    if (!session.isCurrent()) return resolved;
    if (pin === null) {
      missing.set(cacheKey, author);
      continue;
    }
    resolved.set(cacheKey, pin.identityPublicRaw);
    authorKeyCache.set(cacheKey, { ownerId, session, identityPublicRaw: pin.identityPublicRaw, listed: false });
  }
  if (missing.size === 0) return resolved;
  const authorIds = [...new Set([...missing.values()].map((author) => author.authorId))];
  const rows = await fetchDirectoryRows(authorIds);
  if (!session.isCurrent()) return resolved;
  const encodedByKey = new Map<string, string>();
  for (const row of rows) {
    encodedByKey.set(`${row.userId}:${row.generation}`, row.identityPublicKey);
  }
  for (const [cacheKey, author] of missing) {
    const encoded = encodedByKey.get(cacheKey);
    if (encoded === undefined) continue;
    const identityPublicRaw = fromPgBytea(encoded);
    const pin = await getVerificationPin(ownerId, author.authorId, author.authorGeneration);
    if (!session.isCurrent()) return resolved;
    if (pin !== null && !equalBytes(pin.identityPublicRaw, identityPublicRaw)) {
      continue;
    }
    if (pin === null) {
      await setVerificationPin(ownerId, {
        userId: author.authorId,
        generation: author.authorGeneration,
        identityPublicRaw,
      });
      if (!session.isCurrent()) return resolved;
    }
    resolved.set(cacheKey, identityPublicRaw);
    authorKeyCache.set(cacheKey, { ownerId, session, identityPublicRaw, listed: true });
  }
  return resolved;
}

/**
 * A signature that fails under a pinned key is a bad fact only while the directory still lists that key. When it lists
 * another one, the fact stays unread and blocks the group instead of being folded as invalid.
 */
async function signerIsKnown(fact: DecryptedFact): Promise<boolean> {
  if (fact.kind === "membership" || fact.kind === "guest_claim" || fact.signatureValid) return true;
  return (await resolveAuthorKeys([fact], { listed: true })).has(authorCacheKey(fact));
}

export type PrefetchedLedgerPage = { afterSeq: number; page: LedgerSincePage };

async function runGroupSync(
  groupId: string,
  minSeq: number | null,
  prefetched: PrefetchedLedgerPage | null,
  onAsk: () => void,
): Promise<GroupLedgerSync> {
  const session = currentSession();
  const cached = await readCachedLedger(groupId);
  if (!session.isCurrent()) {
    return syncedSoFar(cached ?? emptyEntry(groupId));
  }
  let entry = cached ?? emptyEntry(groupId);
  const readPage = (afterSeq: number) => {
    onAsk();
    return rpc(
      "get_ledger_since",
      {
        p_group_id: groupId,
        p_after_seq: afterSeq,
        p_limit: LEDGER_PAGE_LIMIT,
        p_fact_version: FACT_VERSION,
      },
      decodeLedgerSince,
    );
  };
  let afterSeq = ledgerCursor(cached);
  let page = prefetched !== null && prefetched.afterSeq === afterSeq ? prefetched.page : await readPage(afterSeq);
  if (!session.isCurrent()) return syncedSoFar(entry);
  // Watermarks only grow, so a lower page means the group was rolled back. A single read can lag another tab's
  // cache write, so the cache is dropped only when a second read at the same cursor agrees.
  if (page.ledgerVersion < entry.lastSeq) {
    const confirm = await readPage(afterSeq);
    if (!session.isCurrent()) return syncedSoFar(entry);
    if (confirm.ledgerVersion < entry.lastSeq) {
      await deleteCachedLedger(groupId);
      if (!session.isCurrent()) return syncedSoFar(entry);
      entry = emptyEntry(groupId);
      afterSeq = 0;
      page = await readPage(afterSeq);
      if (!session.isCurrent()) return syncedSoFar(entry);
    } else {
      page = confirm;
    }
  }
  for (;;) {
    const facts = await toCachedFacts(page.facts);
    if (!session.isCurrent()) return syncedSoFar(entry);
    const authorKeys = await resolveAuthorKeys(
      facts.flatMap((fact): AuthorKeyRef[] => {
        const factGroupId =
          fact.kind === "membership" || fact.kind === "guest_claim" ? fact.groupId : fact.envelope.groupId;
        if (factGroupId !== groupId)
          throw new RequestError("invalid_wire", { cause: "Ledger fact belongs to another group" });
        const author = factAuthor(fact);
        return author === null ? [] : [author];
      }),
    );
    if (!session.isCurrent()) return syncedSoFar(entry);
    const keys: LedgerFactKeys = {
      epochKey,
      authorKey: (authorId, authorGeneration) => authorKeys.get(`${authorId}:${authorGeneration}`) ?? null,
    };
    const opened: DecryptedFact[] = [];
    const folded: CachedFact[] = [];
    let blockedAtSeq: number | null = null;
    for (const fact of facts) {
      const decrypted = await openLedgerFact(fact, keys);
      const readable = decrypted !== null && (await signerIsKnown(decrypted));
      if (!session.isCurrent()) return syncedSoFar(entry);
      if (!readable) {
        blockedAtSeq = factSeq(fact);
        break;
      }
      opened.push(decrypted);
      folded.push(fact);
    }
    const nothingNew = entry === cached && opened.length === 0 && blockedAtSeq === cached.blockedAtSeq;
    if (nothingNew) return syncedWith(entry, page);
    entry = {
      foldVersion: FOLD_VERSION,
      groupId,
      lastSeq: opened.length === 0 ? entry.lastSeq : opened[opened.length - 1].seq,
      state: applyFacts(entry.state, opened),
      blockedAtSeq,
    };
    await writeCachedLedger(entry, folded);
    if (!session.isCurrent()) return syncedSoFar(entry);
    if (blockedAtSeq !== null || page.facts.length === 0 || !page.hasMore) break;
    if (minSeq !== null && entry.lastSeq >= minSeq) break;
    afterSeq = entry.lastSeq;
    page = await readPage(afterSeq);
    if (!session.isCurrent()) return syncedSoFar(entry);
  }
  return syncedWith(entry, page);
}

function syncedSoFar(ledger: CachedGroupLedger): GroupLedgerSync {
  return { ledger, reachedSeq: ledger.lastSeq };
}

/** A last page proves its version was read, even when no fact sits at that position. */
function syncedWith(ledger: CachedGroupLedger, page: LedgerSincePage): GroupLedgerSync {
  return { ledger, reachedSeq: ledger.blockedAtSeq === null && !page.hasMore ? page.ledgerVersion : ledger.lastSeq };
}

function emptyEntry(groupId: string): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId, lastSeq: 0, state: emptyGroupLedgerState(groupId), blockedAtSeq: null };
}

function enqueueGroupSync(
  groupId: string,
  minSeq: number | null,
  prefetched: PrefetchedLedgerPage | null,
): Promise<GroupLedgerSync> {
  return queueGroupSync({
    groupId,
    minSeq,
    shareable: prefetched === null,
    run: (onAsk) => runGroupSync(groupId, minSeq, prefetched, onAsk),
  });
}

async function loadLedgerWith(
  groupId: string,
  prefetched: PrefetchedLedgerPage | null,
  onReached: ((reachedSeq: number) => void) | undefined,
): Promise<CachedGroupLedger> {
  const { ledger, reachedSeq } = await enqueueGroupSync(groupId, null, prefetched);
  onReached?.(reachedSeq);
  return ledger;
}

export function loadLedger(groupId: string, onReached?: (reachedSeq: number) => void): Promise<CachedGroupLedger> {
  return loadLedgerWith(groupId, null, onReached);
}

export function loadLedgerFrom(
  groupId: string,
  prefetched: PrefetchedLedgerPage,
  onReached?: (reachedSeq: number) => void,
): Promise<CachedGroupLedger> {
  return loadLedgerWith(groupId, prefetched, onReached);
}

export async function loadLedgerThrough(groupId: string, minSeq: number): Promise<CachedGroupLedger> {
  const session = currentSession();
  const { ledger: entry } = await enqueueGroupSync(groupId, minSeq, null);
  session.assertCurrent();
  if (entry.lastSeq >= minSeq) return entry;
  if (entry.blockedAtSeq !== null) throw new RequestError("group_locked");
  throw new RequestError("invalid_wire", { cause: "Ledger stream did not reach the acknowledged fact" });
}

async function openContentRows(groupId: string, rows: readonly GroupExpenseContentRow[]): Promise<CachedContent[]> {
  const saved: CachedContent[] = [];
  for (const row of rows) {
    const envelopes = await readCachedEnvelopes(row.expenseId);
    const envelope = envelopes.find((candidate) => candidate.versionNo === row.versionNo);
    if (envelope === undefined) continue;
    const epochKeyValue = await epochKey(groupId, row.epoch);
    if (!epochKeyValue) continue;
    try {
      const content = await openExpenseContent(envelope, row.contentCt, epochKeyValue);
      saved.push({ groupId, expenseId: row.expenseId, versionNo: row.versionNo, content });
    } catch {
      // A row whose ciphertext fails the attested hash or canonical decode
      // stays out instead of failing the whole read.
    }
  }
  return saved;
}

export async function savePrefetchedContents(groupId: string, rows: readonly GroupExpenseContentRow[]): Promise<void> {
  if (rows.length === 0) return;
  const session = currentSession();
  const saved = await openContentRows(groupId, rows);
  if (saved.length > 0 && session.isCurrent()) await writeCachedContents(saved);
}

/**
 * Opens exactly the versions the fold selected, each attested by its cached
 * envelope, since the stored head may be a version the fold rejected.
 */
export async function loadContentVersions(
  groupId: string,
  versions: readonly ExpenseVersionRef[],
): Promise<CachedContent[]> {
  const session = currentSession();
  const batches: ExpenseVersionRef[][] = [];
  for (let start = 0; start < versions.length; start += CONTENT_VERSIONS_LIMIT) {
    batches.push(versions.slice(start, start + CONTENT_VERSIONS_LIMIT));
  }
  const opened = await Promise.all(
    batches.map(async (batch) => {
      const rows = await rpc(
        "get_expense_content_versions",
        { p_group_id: groupId, p_versions: batch },
        decodeGroupExpenseContents,
      );
      return openContentRows(groupId, rows);
    }),
  );
  const saved = opened.flat();
  if (saved.length > 0 && session.isCurrent()) await writeCachedContents(saved);
  return saved;
}

export async function loadExpenseHistory(expenseId: string): Promise<ExpenseHistory> {
  const session = currentSession();
  const rows = await rpc("get_expense_history", { p_expense_id: expenseId }, decodeExpenseHistory);
  const entries = await Promise.all(
    rows.map(async (row) => ({ envelope: await toExpenseEnvelope(row), contentCt: row.contentCt })),
  );
  session.assertCurrent();
  entries.sort((a, b) => a.envelope.versionNo - b.envelope.versionNo);
  const authorKeys = await resolveAuthorKeys(
    entries.map(({ envelope }) => ({
      authorId: envelope.authorId,
      authorGeneration: envelope.authorGeneration,
    })),
  );
  session.assertCurrent();
  if (useKeyStore.getState().account === null) throw new RequestError("group_locked");
  const versions: DecryptedExpenseVersion[] = [];
  const contents = new Map<number, ExpenseContent>();
  const contentHashes = new Map<number, Uint8Array>();
  for (const entry of entries) {
    const { envelope } = entry;
    const epochKeyValue = await epochKey(envelope.groupId, envelope.epoch);
    session.assertCurrent();
    if (!epochKeyValue) throw new RequestError("group_locked");
    const author = authorKeys.get(
      authorCacheKey({ authorId: envelope.authorId, authorGeneration: envelope.authorGeneration }),
    );
    const version =
      author === undefined ? unopenedExpenseVersion(envelope) : await openExpenseMoney(envelope, epochKeyValue, author);
    versions.push(version);
    contentHashes.set(envelope.versionNo, envelope.contentHash);
    if (version.signatureValid) {
      try {
        contents.set(envelope.versionNo, await openExpenseContent(envelope, entry.contentCt, epochKeyValue));
      } catch {
        // Tampered or undecodable content keeps the version without display data.
      }
    }
    session.assertCurrent();
  }
  const chainValid = await verifyExpenseChain(entries.map(({ envelope }) => envelope));
  session.assertCurrent();
  return { versions, contents, contentHashes, chainValid };
}
