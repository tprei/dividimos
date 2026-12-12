import type {
  ExpenseEnvelope,
  StoredSettlementEnvelope,
  SettlementVoidEnvelope,
} from "@/lib/ledger/facts/envelope";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import type { ContentV1 } from "@/lib/ledger/facts/types";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { LedgerError } from "./errors";

export const FOLD_VERSION = 6;

export type CachedGroupLedger = {
  foldVersion: number;
  groupId: string;
  lastSeq: number;
  state: GroupLedgerState;
  blockedAtSeq: number | null;
};

export function ledgerCursor(ledger: CachedGroupLedger | null): number {
  if (ledger === null) return 0;
  if (ledger.blockedAtSeq !== null) return ledger.blockedAtSeq - 1;
  return ledger.lastSeq;
}

export type CachedFact =
  | { kind: "expense_version"; envelope: ExpenseEnvelope }
  | { kind: "settlement"; envelope: StoredSettlementEnvelope }
  | { kind: "settlement_void"; envelope: SettlementVoidEnvelope }
  | {
      kind: "membership";
      seq: number;
      groupId: string;
      userId: string;
      change: "invited" | "accepted" | "departed";
      createdAt: string;
    }
  | {
      kind: "guest_claim";
      seq: number;
      groupId: string;
      guestId: string;
      userId: string;
      createdAt: string;
    };

export type CachedContent = {
  groupId: string;
  expenseId: string;
  versionNo: number;
  content: ContentV1;
};

const DB_VERSION = 2;
const GROUPS_STORE = "groups";
const FACTS_STORE = "facts";
const CONTENTS_STORE = "contents";
const EXPENSE_ID_INDEX = "expenseId";
const CONTENTS_GROUP_INDEX = "groupId";

type StoredFact = CachedFact & { expenseId?: string; versionNo?: number };

let operationChain: Promise<unknown> = Promise.resolve();
let cachedDatabase: IDBDatabase | null = null;

// Every exported operation runs under this chain, including wipeLedgerCache,
// so an in-flight write always lands before the database is deleted and can
// never resurrect data after a wipe.
function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = operationChain.then(operation, operation);
  operationChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function requireIndexedDb(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) {
    throw new LedgerError("unknown", { message: "IndexedDB is not available" });
  }
  return factory;
}

function databaseName(): string {
  return `dividimos-facts:${getSupabaseStorageNamespace()}`;
}

function connect(): Promise<IDBDatabase> {
  if (cachedDatabase) return Promise.resolve(cachedDatabase);
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = requireIndexedDb().open(databaseName(), DB_VERSION);
  request.onupgradeneeded = (event) => {
    const database = request.result;
    if (event.oldVersion < 1) {
      database.createObjectStore(GROUPS_STORE, { keyPath: "groupId" });
      database.createObjectStore(FACTS_STORE).createIndex(EXPENSE_ID_INDEX, "expenseId");
      database.createObjectStore(CONTENTS_STORE);
    }
    if (event.oldVersion < 2) {
      const transaction = request.transaction;
      if (transaction === null) {
        throw new LedgerError("unknown", { message: "facts upgrade has no transaction" });
      }
      // Version 1 contents rows predate the groupId index; contents are derived
      // from the server ledger, so they are dropped and recomputed on demand.
      const contents = transaction.objectStore(CONTENTS_STORE);
      contents.clear();
      contents.createIndex(CONTENTS_GROUP_INDEX, "groupId");
    }
  };
  request.onsuccess = () => {
    const database = request.result;
    database.onversionchange = () => {
      database.close();
      if (cachedDatabase === database) cachedDatabase = null;
    };
    cachedDatabase = database;
    resolve(database);
  };
  request.onerror = () =>
    reject(request.error ?? new LedgerError("unknown", { message: "failed to open the facts database" }));
  return promise;
}

function awaitTransaction(transaction: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  transaction.oncomplete = () => resolve();
  transaction.onerror = () =>
    reject(transaction.error ?? new LedgerError("unknown", { message: "facts transaction failed" }));
  transaction.onabort = () =>
    reject(transaction.error ?? new LedgerError("unknown", { message: "facts transaction aborted" }));
  return promise;
}

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new LedgerError("unknown", { message: "facts read failed" }));
  return promise;
}

// Fact keys follow the C6 cache layout `${groupId}:${seq}` for every kind.
function factKey(fact: CachedFact): string {
  const [groupId, seq] =
    fact.kind === "membership" || fact.kind === "guest_claim"
      ? [fact.groupId, fact.seq]
      : [fact.envelope.groupId, fact.envelope.seq];
  return `${groupId}:${seq}`;
}

function factRecord(fact: CachedFact): StoredFact {
  if (fact.kind !== "expense_version") return fact;
  return { ...fact, expenseId: fact.envelope.expenseId, versionNo: fact.envelope.versionNo };
}

function isCachedGroupLedger(row: Record<string, unknown>): row is CachedGroupLedger {
  return (
    row.foldVersion === FOLD_VERSION &&
    typeof row.groupId === "string" &&
    typeof row.lastSeq === "number" &&
    typeof row.state === "object" &&
    row.state !== null &&
    (row.blockedAtSeq === null || typeof row.blockedAtSeq === "number")
  );
}

function parseExpenseVersionFact(row: unknown): { versionNo: number; envelope: ExpenseEnvelope } {
  if (typeof row !== "object" || row === null) {
    throw new LedgerError("unknown", { message: "cached fact record is malformed" });
  }
  const record = row as { kind?: unknown; envelope?: unknown; versionNo?: unknown };
  if (
    record.kind !== "expense_version" ||
    typeof record.envelope !== "object" ||
    record.envelope === null ||
    typeof record.versionNo !== "number"
  ) {
    throw new LedgerError("unknown", { message: "cached fact record is malformed" });
  }
  return { versionNo: record.versionNo, envelope: record.envelope as ExpenseEnvelope };
}

function parseContentRow(row: unknown): CachedContent {
  if (typeof row !== "object" || row === null) {
    throw new LedgerError("unknown", { message: "cached content record is malformed" });
  }
  const record = row as {
    groupId?: unknown;
    expenseId?: unknown;
    versionNo?: unknown;
    content?: unknown;
  };
  if (
    typeof record.groupId !== "string" ||
    typeof record.expenseId !== "string" ||
    typeof record.versionNo !== "number" ||
    typeof record.content !== "object" ||
    record.content === null
  ) {
    throw new LedgerError("unknown", { message: "cached content record is malformed" });
  }
  return {
    groupId: record.groupId,
    expenseId: record.expenseId,
    versionNo: record.versionNo,
    content: record.content as ContentV1,
  };
}

function contentsRange(expenseId: string): IDBKeyRange {
  return IDBKeyRange.bound(`${expenseId}:`, `${expenseId}:\uffff`);
}

export function loadGroupLedger(groupId: string): Promise<CachedGroupLedger | null> {
  return runExclusive(async () => {
    const database = await connect();
    const stored = await readRequest(
      database.transaction(GROUPS_STORE, "readonly").objectStore(GROUPS_STORE).get(groupId),
    );
    if (stored === undefined) return null;
    if (typeof stored !== "object" || stored === null) {
      throw new LedgerError("unknown", { message: "cached ledger record is malformed" });
    }
    const row = stored as Record<string, unknown>;
    if (row.groupId !== groupId) {
      throw new LedgerError("unknown", { message: "cached ledger record is malformed" });
    }
    if (!isCachedGroupLedger(row)) {
      const stale = database.transaction(GROUPS_STORE, "readwrite");
      stale.objectStore(GROUPS_STORE).delete(groupId);
      awaitTransaction(stale).catch(() => undefined);
      return null;
    }
    return row;
  });
}

export function saveGroupLedger(entry: CachedGroupLedger, facts: readonly CachedFact[]): Promise<void> {
  return runExclusive(async () => {
    const database = await connect();
    const transaction = database.transaction([GROUPS_STORE, FACTS_STORE], "readwrite");
    transaction.objectStore(GROUPS_STORE).put(entry);
    const store = transaction.objectStore(FACTS_STORE);
    for (const fact of facts) {
      store.put(factRecord(fact), factKey(fact));
    }
    return awaitTransaction(transaction);
  });
}

function deleteGroupContents(store: IDBObjectStore, groupId: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const request = store.index(CONTENTS_GROUP_INDEX).openKeyCursor(groupId);
  request.onerror = () =>
    reject(request.error ?? new LedgerError("unknown", { message: "failed to clear group contents" }));
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor === null) {
      resolve();
      return;
    }
    store.delete(cursor.primaryKey);
    cursor.continue();
  };
  return promise;
}

// Drops one group's facts, contents, and watermark in a single transaction so
// a cleared group can never keep contents whose facts are gone.
export function deleteGroupLedger(groupId: string): Promise<void> {
  return runExclusive(async () => {
    const database = await connect();
    const transaction = database.transaction([GROUPS_STORE, FACTS_STORE, CONTENTS_STORE], "readwrite");
    transaction.objectStore(GROUPS_STORE).delete(groupId);
    transaction.objectStore(FACTS_STORE).delete(IDBKeyRange.bound(`${groupId}:`, `${groupId}:\uffff`));
    await deleteGroupContents(transaction.objectStore(CONTENTS_STORE), groupId);
    return awaitTransaction(transaction);
  });
}

export function loadExpenseEnvelopes(expenseId: string): Promise<ExpenseEnvelope[]> {
  return runExclusive(async () => {
    const database = await connect();
    const index = database
      .transaction(FACTS_STORE, "readonly")
      .objectStore(FACTS_STORE)
      .index(EXPENSE_ID_INDEX);
    const rows = await readRequest<unknown[]>(index.getAll(expenseId));
    const versions = rows.map((row) => parseExpenseVersionFact(row));
    return versions.sort((a, b) => a.versionNo - b.versionNo).map((version) => version.envelope);
  });
}

export function loadCachedFactsAt(groupId: string, seqs: readonly number[]): Promise<readonly CachedFact[]> {
  return runExclusive(async () => {
    const database = await connect();
    const store = database.transaction(FACTS_STORE, "readonly").objectStore(FACTS_STORE);
    const rows = await Promise.all(
      seqs.map((seq) => readRequest<CachedFact | undefined>(store.get(`${groupId}:${seq}`))),
    );
    return rows.filter((row): row is CachedFact => row !== undefined);
  });
}

export function saveContents(rows: readonly CachedContent[]): Promise<void> {
  return runExclusive(async () => {
    const database = await connect();
    const transaction = database.transaction(CONTENTS_STORE, "readwrite");
    const store = transaction.objectStore(CONTENTS_STORE);
    for (const row of rows) {
      store.put(row, `${row.expenseId}:${row.versionNo}`);
    }
    return awaitTransaction(transaction);
  });
}

export function loadContents(expenseIds: readonly string[]): Promise<Map<string, Map<number, ContentV1>>> {
  return runExclusive(async () => {
    const database = await connect();
    const store = database.transaction(CONTENTS_STORE, "readonly").objectStore(CONTENTS_STORE);
    const contents = new Map<string, Map<number, ContentV1>>();
    for (const expenseId of expenseIds) {
      const rows = await readRequest<unknown[]>(store.getAll(contentsRange(expenseId)));
      const byVersion = new Map<number, ContentV1>();
      for (const row of rows) {
        const parsed = parseContentRow(row);
        if (parsed.expenseId !== expenseId) continue;
        byVersion.set(parsed.versionNo, parsed.content);
      }
      if (byVersion.size > 0) contents.set(expenseId, byVersion);
    }
    return contents;
  });
}

export async function wipeLedgerCache(): Promise<void> {
  await runExclusive(async () => {
    if (cachedDatabase) {
      cachedDatabase.close();
      cachedDatabase = null;
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const request = requireIndexedDb().deleteDatabase(databaseName());
    request.onblocked = () => resolve();
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new LedgerError("unknown", { message: "failed to delete the facts database" }));
    await promise;
  });
}
