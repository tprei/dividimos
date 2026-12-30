import * as z from "zod/mini";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { decodeWire, WireId, WireString } from "@/shared/kernel/wire";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";

export type AttemptKind = "group-payment" | "dm-charge" | "dm-split" | "dm-draft";

type Attempt = {
  input: string;
  id: string;
  /** A retry was refused, but the first request sent under this id can still arrive. */
  isLate?: boolean;
};

type HeldAttempt = Attempt & { landed: boolean };

const KINDS: readonly AttemptKind[] = ["group-payment", "dm-charge", "dm-split", "dm-draft"];

const STORAGE_PREFIX = "dividimos-attempt-v1:";

const StoredAttemptSchema = z.object({ input: WireString, id: WireId, isLate: z.optional(z.boolean()) });

const held = new Map<string, HeldAttempt>();

export function attemptScope(userId: string, groupId: string): string {
  return `${userId}:${groupId}`;
}

function kindPrefix(kind: AttemptKind): string {
  return `${STORAGE_PREFIX}${kind}:${getSupabaseStorageNamespace()}:`;
}

function storageKey(kind: AttemptKind, scope: string): string {
  return `${kindPrefix(kind)}${scope}`;
}

function withStorage<T>(fallback: T, run: (storage: Storage) => T): T {
  if (typeof window === "undefined") return fallback;
  try {
    return run(window.localStorage);
  } catch (error) {
    if (error instanceof DOMException) return fallback;
    throw error;
  }
}

function decodeStored(raw: string): Attempt | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const decoded = decodeWire(StoredAttemptSchema, parsed);
  return decoded.ok ? decoded.value : null;
}

function readStored(key: string): Attempt | null {
  return withStorage<Attempt | null>(null, (storage) => {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const stored = decodeStored(raw);
    if (stored === null) storage.removeItem(key);
    return stored;
  });
}

function removeStored(key: string): void {
  withStorage<void>(undefined, (storage) => {
    storage.removeItem(key);
  });
}

function store(key: string, { input, id, isLate }: Attempt): void {
  withStorage<void>(undefined, (storage) => {
    storage.setItem(key, JSON.stringify({ input, id, isLate }));
  });
}

/**
 * The same input gets the same id until the write is acknowledged or the ledger ends it. This page's copy wins over
 * storage, which another tab or a full disk can empty; storage is what survives a reload.
 */
export function attemptIdFor(kind: AttemptKind, scope: string, input: string): string {
  const key = storageKey(kind, scope);
  const mine = held.get(key);
  if (mine !== undefined && mine.input === input) return mine.id;
  const stored = readStored(key);
  if (stored !== null && stored.input === input) {
    held.set(key, { ...stored, landed: false });
    return stored.id;
  }
  const attempt: Attempt = { input, id: crypto.randomUUID() };
  store(key, attempt);
  held.set(key, { ...attempt, landed: false });
  return attempt.id;
}

/**
 * Call when the user starts this write over, which is when its sheet opens. An id this page saw land is dropped, so the
 * next write is a new one. An id still in storage is taken into the page, so a ledger read that lands before the user
 * confirms cannot turn the redo into a second write.
 */
export function beginAttempt(kind: AttemptKind, scope: string): void {
  const key = storageKey(kind, scope);
  const mine = held.get(key);
  if (mine !== undefined && !mine.landed) return;
  const stored = readStored(key);
  if (stored === null) held.delete(key);
  else held.set(key, { ...stored, landed: false });
}

/**
 * Call when a retry is refused and its first request may still arrive. What is sent next goes out under the same id,
 * whatever it is, so the server can never store both.
 */
export function keepLateAttemptId(kind: AttemptKind, scope: string, id: string): void {
  const key = storageKey(kind, scope);
  const mine = held.get(key);
  if (mine?.id !== id) return;
  const late = { ...mine, isLate: true };
  store(key, late);
  held.set(key, late);
}

export function lateAttemptId(kind: AttemptKind, scope: string): string | null {
  const key = storageKey(kind, scope);
  const attempt = held.get(key) ?? readStored(key);
  return attempt?.isLate ? attempt.id : null;
}

export function forgetAttemptId(kind: AttemptKind, scope: string, id: string): boolean {
  const key = storageKey(kind, scope);
  const wasHeld = held.get(key)?.id === id;
  if (wasHeld) held.delete(key);
  if (readStored(key)?.id === id) removeStored(key);
  return wasHeld;
}

export const ENDING_CODES: ReadonlySet<RequestErrorCode> = new Set([
  "fact_rejected",
  "expense_deleted",
  "settlement_voided",
]);

/** An answer no retry under the same id can change. */
export function endsAttempt(error: unknown): boolean {
  return error instanceof RequestError && ENDING_CODES.has(error.code);
}

/**
 * Forgets the stored copy of an id the verified ledger holds, so a later page starts a new one. The page that sent it
 * keeps its own copy until the write begins again: a retry from the sheet still open must stay the same write.
 */
export function forgetLandedAttemptIds(userId: string, groupId: string, ledger: GroupLedgerState): void {
  const scope = attemptScope(userId, groupId);
  const inLedger = (id: string) => ledger.settlements.has(id) || ledger.expenses.has(id);
  for (const kind of KINDS) {
    const key = storageKey(kind, scope);
    const stored = readStored(key);
    if (stored !== null && inLedger(stored.id)) removeStored(key);
    const mine = held.get(key);
    if (mine !== undefined && !mine.landed && inLedger(mine.id)) held.set(key, { ...mine, landed: true });
  }
}

export function clearAttemptIds(): void {
  held.clear();
  const prefixes = KINDS.map(kindPrefix);
  withStorage<void>(undefined, (storage) => {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && prefixes.some((prefix) => key.startsWith(prefix))) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  });
}
