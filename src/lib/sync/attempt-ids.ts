import { z } from "zod/mini";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { decodeWire, WireId, WireString } from "@/lib/wire";

export type AttemptKind = "group-payment" | "dm-charge" | "dm-split" | "dm-draft";

type StoredAttempt = { input: string; id: string };

const KINDS: readonly AttemptKind[] = ["group-payment", "dm-charge", "dm-split", "dm-draft"];

const STORAGE_PREFIX = "dividimos-attempt-v1:";

const StoredAttemptSchema = z.object({ input: WireString, id: WireId });

const held = new Map<string, string>();

export function attemptScope(userId: string, groupId: string): string {
  return `${userId}:${groupId}`;
}

function storageKey(kind: AttemptKind, scope: string): string {
  return `${STORAGE_PREFIX}${kind}:${getSupabaseStorageNamespace()}:${scope}`;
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

function decodeStored(raw: string): StoredAttempt | null {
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

function readStored(key: string): StoredAttempt | null {
  return withStorage<StoredAttempt | null>(null, (storage) => {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const stored = decodeStored(raw);
    if (stored === null) storage.removeItem(key);
    return stored;
  });
}

/**
 * The id stays the same for the same input until the write is acknowledged or rejected by the ledger; a verified ledger read forgets it only when this page is not holding it.
 */
export function attemptIdFor(kind: AttemptKind, scope: string, input: string): string {
  const key = storageKey(kind, scope);
  const stored = readStored(key);
  if (stored !== null && stored.input === input) {
    held.set(key, stored.id);
    return stored.id;
  }
  const id = crypto.randomUUID();
  withStorage<void>(undefined, (storage) => {
    storage.setItem(key, JSON.stringify({ input, id }));
  });
  held.set(key, id);
  return id;
}

export function forgetAttemptId(kind: AttemptKind, scope: string, id: string): void {
  const key = storageKey(kind, scope);
  if (held.get(key) === id) held.delete(key);
  const stored = readStored(key);
  if (stored !== null && stored.id === id) {
    withStorage<void>(undefined, (storage) => {
      storage.removeItem(key);
    });
  }
}

export function releaseAttemptId(kind: AttemptKind, scope: string): void {
  held.delete(storageKey(kind, scope));
}

export function forgetLandedAttemptIds(userId: string, groupId: string, ledger: GroupLedgerState): void {
  const scope = attemptScope(userId, groupId);
  for (const kind of KINDS) {
    const key = storageKey(kind, scope);
    const stored = readStored(key);
    if (stored !== null && held.get(key) !== stored.id && (ledger.settlements.has(stored.id) || ledger.expenses.has(stored.id))) {
      forgetAttemptId(kind, scope, stored.id);
    }
  }
}

export function clearAttemptIds(): void {
  held.clear();
  const marker = `:${getSupabaseStorageNamespace()}:`;
  withStorage<void>(undefined, (storage) => {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(STORAGE_PREFIX) && key.includes(marker)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  });
}
