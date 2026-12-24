import { equalBytes, fromPgBytea } from "@/shared/kernel/bytes";
import { getVerificationPin, setVerificationPin } from "@/keys/infrastructure/key-storage";
import {
  openExpenseContent,
  openExpenseMoney,
  verifyExpenseChain,
  type ExpenseEnvelope,
} from "@/ledger/infrastructure/fact-envelope";
import { applyFacts, emptyGroupLedgerState } from "@/ledger/domain/fold";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedFact,
} from "@/ledger/domain/facts";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { fetchDirectoryRows } from "@/keys/application/trusted-keys";
import { epochKey } from "@/keys/application/load-group-keys";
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
  type CachedGroupLedger,
} from "@/ledger/infrastructure/ledger-cache";
import { factAuthor, factSeq, openLedgerFact, type AuthorKeyRef, type LedgerFactKeys } from "@/ledger/infrastructure/open-fact";
import {
  decodeExpenseHistory,
  decodeGroupExpenseContents,
  decodeLedgerSince,
  decodeMyExpenseContents,
  toCachedFacts,
  toExpenseEnvelope,
  type GroupExpenseContentRow,
  type LedgerSincePage,
} from "@/ledger/infrastructure/ledger-wire";
import { useKeyStore } from "@/keys/application/keys-store";

const LEDGER_PAGE_LIMIT = 500;
const EXPENSE_CONTENTS_PAGE_LIMIT = 30;
const MY_EXPENSE_CONTENTS_PAGE_LIMIT = 50;
const CONTENT_VERSIONS_LIMIT = 50;

export type ExpenseVersionRef = { expenseId: string; versionNo: number };

export type ExpenseContentsCursor = { createdAt: string; id: string };

export type ExpenseContentsPage = {
  contents: Map<string, ContentV1>;
  nextCursor: ExpenseContentsCursor | null;
};

export type ExpenseHistory = {
  versions: DecryptedExpenseVersion[];
  contents: Map<number, ContentV1>;
  contentHashes: Map<number, Uint8Array>;
  chainValid: boolean;
};

const authorKeyCache = new Map<string, { ownerId: string; authGeneration: number; identityPublicRaw: Uint8Array }>();

const groupSyncsInFlight = new Map<string, Promise<CachedGroupLedger>>();

function authorCacheKey(author: AuthorKeyRef): string {
  return `${author.authorId}:${author.authorGeneration}`;
}

export async function resolveAuthorKeys(authors: readonly AuthorKeyRef[]): Promise<Map<string, Uint8Array>> {
  const auth = getAuthGeneration();
  const ownerId = useKeyStore.getState().account?.userId ?? null;
  const resolved = new Map<string, Uint8Array>();
  if (ownerId === null) return resolved;
  const missing = new Map<string, AuthorKeyRef>();
  for (const author of authors) {
    const cacheKey = authorCacheKey(author);
    const cached = authorKeyCache.get(cacheKey);
    if (cached !== undefined && cached.authGeneration === auth && cached.ownerId === ownerId) {
      resolved.set(cacheKey, cached.identityPublicRaw);
      continue;
    }
    authorKeyCache.delete(cacheKey);
    missing.set(cacheKey, author);
  }
  if (missing.size === 0) return resolved;
  const authorIds = [...new Set([...missing.values()].map((author) => author.authorId))];
  const rows = await fetchDirectoryRows(authorIds);
  if (getAuthGeneration() !== auth) return resolved;
  const encodedByKey = new Map<string, string>();
  for (const row of rows) {
    encodedByKey.set(`${row.userId}:${row.generation}`, row.identityPublicKey);
  }
  for (const [cacheKey, author] of missing) {
    const encoded = encodedByKey.get(cacheKey);
    if (encoded === undefined) continue;
    const identityPublicRaw = fromPgBytea(encoded);
    const pin = await getVerificationPin(ownerId, author.authorId, author.authorGeneration);
    if (getAuthGeneration() !== auth) return resolved;
    if (pin !== null && !equalBytes(pin.identityPublicRaw, identityPublicRaw)) {
      continue;
    }
    if (pin === null) {
      await setVerificationPin(ownerId, {
        userId: author.authorId,
        generation: author.authorGeneration,
        identityPublicRaw,
      });
      if (getAuthGeneration() !== auth) return resolved;
    }
    resolved.set(cacheKey, identityPublicRaw);
    authorKeyCache.set(cacheKey, { ownerId, authGeneration: auth, identityPublicRaw });
  }
  return resolved;
}

export type PrefetchedLedgerPage = { afterSeq: number; page: LedgerSincePage };

async function runGroupSync(
  groupId: string,
  minSeq: number | null,
  prefetched: PrefetchedLedgerPage | null,
): Promise<CachedGroupLedger> {
  const auth = getAuthGeneration();
  const cached = await readCachedLedger(groupId);
  if (getAuthGeneration() !== auth) {
    return cached ?? emptyEntry(groupId);
  }
  let entry = cached ?? emptyEntry(groupId);
  const readPage = (afterSeq: number) =>
    rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: afterSeq, p_limit: LEDGER_PAGE_LIMIT }, decodeLedgerSince);
  let afterSeq = ledgerCursor(cached);
  let page = prefetched !== null && prefetched.afterSeq === afterSeq
    ? prefetched.page
    : await readPage(afterSeq);
  if (getAuthGeneration() !== auth) return entry;
  // Watermarks only grow, so a lower page means the group was rolled back. A single read can lag another tab's
  // cache write, so the cache is dropped only when a second read at the same cursor agrees.
  if (page.ledgerVersion < entry.lastSeq) {
    const confirm = await readPage(afterSeq);
    if (getAuthGeneration() !== auth) return entry;
    if (confirm.ledgerVersion < entry.lastSeq) {
      await deleteCachedLedger(groupId);
      if (getAuthGeneration() !== auth) return entry;
      entry = emptyEntry(groupId);
      afterSeq = 0;
      page = await readPage(afterSeq);
      if (getAuthGeneration() !== auth) return entry;
    } else {
      page = confirm;
    }
  }
  for (;;) {
    const facts = await toCachedFacts(page.facts);
    if (getAuthGeneration() !== auth) return entry;
    const authorKeys = await resolveAuthorKeys(
      facts.flatMap((fact): AuthorKeyRef[] => {
        const factGroupId = fact.kind === "membership" || fact.kind === "guest_claim" ? fact.groupId : fact.envelope.groupId;
        if (factGroupId !== groupId) throw new RequestError("invalid_wire", { cause: "Ledger fact belongs to another group" });
        const author = factAuthor(fact);
        return author === null ? [] : [author];
      }),
    );
    if (getAuthGeneration() !== auth) return entry;
    const keys: LedgerFactKeys = {
      epochKey,
      authorKey: (authorId, authorGeneration) => authorKeys.get(`${authorId}:${authorGeneration}`) ?? null,
    };
    const opened: DecryptedFact[] = [];
    const folded: CachedFact[] = [];
    let blockedAtSeq: number | null = null;
    for (const fact of facts) {
      const decrypted = await openLedgerFact(fact, keys);
      if (getAuthGeneration() !== auth) return entry;
      if (decrypted === null) {
        blockedAtSeq = factSeq(fact);
        break;
      }
      opened.push(decrypted);
      folded.push(fact);
    }
    entry = {
      foldVersion: FOLD_VERSION,
      groupId,
      lastSeq: opened.length === 0 ? entry.lastSeq : opened[opened.length - 1].seq,
      state: applyFacts(entry.state, opened),
      blockedAtSeq,
    };
    if (getAuthGeneration() !== auth) return entry;
    await writeCachedLedger(entry, folded);
    if (getAuthGeneration() !== auth) return entry;
    if (blockedAtSeq !== null || page.facts.length === 0 || !page.hasMore) break;
    if (minSeq !== null && entry.lastSeq >= minSeq) break;
    afterSeq = entry.lastSeq;
    page = await readPage(afterSeq);
    if (getAuthGeneration() !== auth) return entry;
  }
  return entry;
}

function emptyEntry(groupId: string): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId, lastSeq: 0, state: emptyGroupLedgerState(groupId), blockedAtSeq: null };
}

function enqueueGroupSync(
  groupId: string,
  minSeq: number | null,
  prefetched: PrefetchedLedgerPage | null,
): Promise<CachedGroupLedger> {
  const auth = getAuthGeneration();
  const key = `${auth}:${groupId}`;
  const previous = groupSyncsInFlight.get(key);
  const sync = (async (): Promise<CachedGroupLedger> => {
    if (previous !== undefined) {
      const prior = await previous.catch(() => null);
      if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
      if (prefetched === null && prior !== null && (minSeq === null || prior.lastSeq >= minSeq)) return prior;
    }
    return await runGroupSync(groupId, minSeq, prefetched);
  })();
  groupSyncsInFlight.set(key, sync);
  sync
    .finally(() => {
      if (groupSyncsInFlight.get(key) === sync) groupSyncsInFlight.delete(key);
    })
    .catch(() => undefined);
  return sync;
}

export function loadLedger(groupId: string): Promise<CachedGroupLedger> {
  return enqueueGroupSync(groupId, null, null);
}

export function loadLedgerFrom(groupId: string, prefetched: PrefetchedLedgerPage): Promise<CachedGroupLedger> {
  return enqueueGroupSync(groupId, null, prefetched);
}

export async function loadLedgerThrough(groupId: string, minSeq: number): Promise<CachedGroupLedger> {
  const auth = getAuthGeneration();
  const entry = await enqueueGroupSync(groupId, minSeq, null);
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  if (entry.lastSeq >= minSeq) return entry;
  if (entry.blockedAtSeq !== null) throw new RequestError("group_locked");
  throw new RequestError("invalid_wire", { cause: "Ledger stream did not reach the acknowledged fact" });
}

async function openContentRows<Row extends GroupExpenseContentRow>(
  rows: readonly Row[],
  groupIdOf: (row: Row) => string,
): Promise<{ saved: CachedContent[]; contents: Map<string, ContentV1> }> {
  const saved: CachedContent[] = [];
  const contents = new Map<string, ContentV1>();
  for (const row of rows) {
    const envelopes = await readCachedEnvelopes(row.expenseId);
    const envelope = envelopes.find((candidate) => candidate.versionNo === row.versionNo);
    if (envelope === undefined) continue;
    const epochKeyValue = await epochKey(groupIdOf(row), row.epoch);
    if (!epochKeyValue) continue;
    try {
      const content = await openExpenseContent(envelope, row.contentCt, epochKeyValue);
      contents.set(row.expenseId, content);
      saved.push({ groupId: groupIdOf(row), expenseId: row.expenseId, versionNo: row.versionNo, content });
    } catch {
      // A row whose ciphertext fails the attested hash or canonical decode
      // stays out of the page instead of poisoning the cursor.
    }
  }
  return { saved, contents };
}

export async function savePrefetchedContents(groupId: string, rows: readonly GroupExpenseContentRow[]): Promise<void> {
  if (rows.length === 0) return;
  const auth = getAuthGeneration();
  const { saved } = await openContentRows(rows, () => groupId);
  if (saved.length > 0 && getAuthGeneration() === auth) await writeCachedContents(saved);
}

function nextCursorOf(rows: readonly GroupExpenseContentRow[], limit: number): ExpenseContentsCursor | null {
  if (rows.length < limit) return null;
  const last = rows[rows.length - 1];
  return { createdAt: last.createdAt, id: last.expenseId };
}

export async function loadExpenseContents(
  groupId: string,
  cursor?: ExpenseContentsCursor,
): Promise<ExpenseContentsPage> {
  const auth = getAuthGeneration();
  const rows = await rpc(
    "get_expense_contents",
    {
      p_group_id: groupId,
      ...(cursor === undefined
        ? {}
        : { p_before_created_at: cursor.createdAt, p_before_id: cursor.id }),
      p_limit: EXPENSE_CONTENTS_PAGE_LIMIT,
    },
    decodeGroupExpenseContents,
  );
  const decoded = await openContentRows(rows, () => groupId);
  if (decoded.saved.length > 0 && getAuthGeneration() === auth) {
    await writeCachedContents(decoded.saved);
  }
  return { contents: decoded.contents, nextCursor: nextCursorOf(rows, EXPENSE_CONTENTS_PAGE_LIMIT) };
}

export async function loadMyExpenseContents(cursor?: ExpenseContentsCursor): Promise<ExpenseContentsPage> {
  const auth = getAuthGeneration();
  const rows = await rpc(
    "get_my_expense_contents",
    {
      ...(cursor === undefined
        ? {}
        : { p_before_created_at: cursor.createdAt, p_before_id: cursor.id }),
      p_limit: MY_EXPENSE_CONTENTS_PAGE_LIMIT,
    },
    decodeMyExpenseContents,
  );
  const decoded = await openContentRows(rows, (row) => row.groupId);
  if (decoded.saved.length > 0 && getAuthGeneration() === auth) {
    await writeCachedContents(decoded.saved);
  }
  return { contents: decoded.contents, nextCursor: nextCursorOf(rows, MY_EXPENSE_CONTENTS_PAGE_LIMIT) };
}

/**
 * Opens exactly the versions the fold selected, each attested by its cached
 * envelope, since the stored head may be a version the fold rejected.
 */
export async function loadContentVersions(
  groupId: string,
  versions: readonly ExpenseVersionRef[],
): Promise<CachedContent[]> {
  const auth = getAuthGeneration();
  const batches: ExpenseVersionRef[][] = [];
  for (let start = 0; start < versions.length; start += CONTENT_VERSIONS_LIMIT) {
    batches.push(versions.slice(start, start + CONTENT_VERSIONS_LIMIT));
  }
  const opened = await Promise.all(batches.map(async (batch) => {
    const rows = await rpc(
      "get_expense_content_versions",
      { p_group_id: groupId, p_versions: batch },
      decodeGroupExpenseContents,
    );
    return (await openContentRows(rows, () => groupId)).saved;
  }));
  const saved = opened.flat();
  if (saved.length > 0 && getAuthGeneration() === auth) await writeCachedContents(saved);
  return saved;
}

function unverifiedExpenseVersion(envelope: ExpenseEnvelope): DecryptedExpenseVersion {
  return {
    kind: "expense_version",
    seq: envelope.seq,
    groupId: envelope.groupId,
    expenseId: envelope.expenseId,
    versionNo: envelope.versionNo,
    authorId: envelope.authorId,
    authorGeneration: envelope.authorGeneration,
    epoch: envelope.epoch,
    schemaVersion: envelope.schemaVersion,
    lifecycle: envelope.lifecycle,
    participantUserIds: envelope.participantUserIds,
    guestIds: envelope.guestIds,
    money: null,
    moneyJson: null,
    signatureValid: false,
    createdAt: envelope.createdAt,
  };
}

export async function loadExpenseHistory(expenseId: string): Promise<ExpenseHistory> {
  const auth = getAuthGeneration();
  const rows = await rpc("get_expense_history", { p_expense_id: expenseId }, decodeExpenseHistory);
  const entries = await Promise.all(
    rows.map(async (row) => ({ envelope: await toExpenseEnvelope(row), contentCt: row.contentCt })),
  );
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  entries.sort((a, b) => a.envelope.versionNo - b.envelope.versionNo);
  const authorKeys = await resolveAuthorKeys(
    entries.map(({ envelope }) => ({
      authorId: envelope.authorId,
      authorGeneration: envelope.authorGeneration,
    })),
  );
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  const versions: DecryptedExpenseVersion[] = [];
  const contents = new Map<number, ContentV1>();
  const contentHashes = new Map<number, Uint8Array>();
  for (const entry of entries) {
    const { envelope } = entry;
    const epochKeyValue = await epochKey(envelope.groupId, envelope.epoch);
    if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
    if (!epochKeyValue) throw new RequestError("group_locked");
    const author = authorKeys.get(
      authorCacheKey({ authorId: envelope.authorId, authorGeneration: envelope.authorGeneration }),
    );
    const version = author === undefined
      ? unverifiedExpenseVersion(envelope)
      : await openExpenseMoney(envelope, epochKeyValue, author);
    versions.push(version);
    contentHashes.set(envelope.versionNo, envelope.contentHash);
    if (version.signatureValid) {
      try {
        contents.set(envelope.versionNo, await openExpenseContent(envelope, entry.contentCt, epochKeyValue));
      } catch {
        // Tampered or undecodable content keeps the version without display data.
      }
    }
    if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  }
  const chainValid = await verifyExpenseChain(entries.map(({ envelope }) => envelope));
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  return { versions, contents, contentHashes, chainValid };
}
