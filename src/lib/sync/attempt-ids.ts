import { z } from "zod/mini";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { decodeWire, WireId, WireString } from "@/lib/wire";
import { LedgerError } from "./errors";

export type AttemptKind = "group-payment" | "dm-charge" | "dm-split" | "dm-draft";

type Attempt = { input: string; id: string };

const KINDS: readonly AttemptKind[] = ["group-payment", "dm-charge", "dm-split", "dm-draft"];

const STORAGE_PREFIX = "dividimos-attempt-v1:";

const StoredAttemptSchema = z.object({ input: WireString, id: WireId });

const held = new Map<string, Attempt>();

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
    held.set(key, stored);
    return stored.id;
  }
  const attempt: Attempt = { input, id: crypto.randomUUID() };
  withStorage<void>(undefined, (storage) => {
    storage.setItem(key, JSON.stringify(attempt));
  });
  held.set(key, attempt);
  return attempt.id;
}

export function forgetAttemptId(kind: AttemptKind, scope: string, id: string): void {
  const key = storageKey(kind, scope);
  if (held.get(key)?.id === id) held.delete(key);
  if (readStored(key)?.id === id) removeStored(key);
}

export function releaseAttemptId(kind: AttemptKind, scope: string): void {
  held.delete(storageKey(kind, scope));
}

const ENDING_CODES: ReadonlySet<string> = new Set(["fact_rejected", "expense_deleted", "settlement_voided"]);

/** An answer no retry under the same id can change. */
export function endsAttempt(error: unknown): boolean {
  return error instanceof LedgerError && ENDING_CODES.has(error.code);
}

/**
 * Forgets the stored copy of an id the verified ledger holds, so a later page starts a new one. The page that sent it
 * keeps its own copy: its retry must still be recognized as the same write.
 */
export function forgetLandedAttemptIds(userId: string, groupId: string, ledger: GroupLedgerState): void {
  const scope = attemptScope(userId, groupId);
  for (const kind of KINDS) {
    const key = storageKey(kind, scope);
    const stored = readStored(key);
    if (stored !== null && (ledger.settlements.has(stored.id) || ledger.expenses.has(stored.id))) removeStored(key);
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
