import { create, type StoreApi, type UseBoundStore } from "zustand";
import { isRecord } from "@/lib/ledger/decode-expense";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { isUnknownOutcome, LedgerError, ledgerErrorMessage, logSyncFailure } from "./errors";

export type FrozenSend = { groupId: string };

export type FrozenAttempt<S extends FrozenSend> = { clientId: string; sent: S };

export type FrozenEntry<S extends FrozenSend, V> =
  | { state: "sending"; attempt: FrozenAttempt<S>; view: V }
  | { state: "unknown"; attempt: FrozenAttempt<S>; view: V; hidden: boolean }
  | { state: "saved" }
  | { state: "refused"; message: string };

type InFlight<S extends FrozenSend, V> = Extract<FrozenEntry<S, V>, { state: "sending" | "unknown" }>;

export type FrozenLanding = "absent" | "valid" | "rejected";

type Landing = (ledger: GroupLedgerState, clientId: string) => FrozenLanding;

type EntryMap<S extends FrozenSend, V> = Record<string, FrozenEntry<S, V> | undefined>;

type FrozenState<S extends FrozenSend, V> = { entries: EntryMap<S, V> };

export type FrozenStore<S extends FrozenSend, V> = UseBoundStore<StoreApi<FrozenState<S, V>>>;

export type FrozenOutcome<A> =
  | { kind: "saved"; ack: A }
  | { kind: "refused"; message: string }
  | { kind: "unknown" }
  | { kind: "unresolved" };

type Registration = {
  clear: () => void;
  settle: (groupId: string, ledger: GroupLedgerState) => void;
};

const KEY_PREFIX = "dividimos-frozen-";
const WRITE_DEADLINE_MS = 25_000;
const registrations = new Set<Registration>();

export function frozenAttemptScope(userId: string, groupId: string): string {
  return `${userId}:${groupId}`;
}

function browserStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch (error) {
    logSyncFailure("frozen-attempts", error);
    return undefined;
  }
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null) keys.push(key);
  }
  return keys;
}

function isInNamespace(key: string, namespace: string): boolean {
  return key.includes(`:${namespace}:`) || key.endsWith(`:${namespace}`);
}

function failureReporter(context: string): (operation: () => void) => void {
  let reported = false;
  return (operation) => {
    try {
      operation();
    } catch (error) {
      if (reported) return;
      reported = true;
      logSyncFailure(context, error);
    }
  };
}

function isInFlight<S extends FrozenSend, V>(entry: FrozenEntry<S, V> | undefined): entry is InFlight<S, V> {
  return entry?.state === "sending" || entry?.state === "unknown";
}

function encodeEntry<S extends FrozenSend, V>(entry: InFlight<S, V>): string {
  return JSON.stringify({ attempt: entry.attempt, view: entry.view, hidden: entry.state === "unknown" && entry.hidden });
}

function decodeEntry<S extends FrozenSend, V>(raw: string | null): FrozenEntry<S, V> | undefined {
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const { attempt, view, hidden } = parsed;
  if (!isRecord(attempt) || typeof attempt.clientId !== "string") return undefined;
  if (!isRecord(attempt.sent) || typeof attempt.sent.groupId !== "string") return undefined;
  return { state: "unknown", attempt: attempt as FrozenAttempt<S>, view: view as V, hidden: hidden === true };
}

function settleStore<S extends FrozenSend, V>(
  store: FrozenStore<S, V>,
  groupId: string,
  ledger: GroupLedgerState,
  landing: Landing,
): void {
  const { entries } = store.getState();
  const next: EntryMap<S, V> = { ...entries };
  let changed = false;
  for (const [scope, entry] of Object.entries(entries)) {
    if (!isInFlight(entry) || entry.attempt.sent.groupId !== groupId) continue;
    const verdict = landing(ledger, entry.attempt.clientId);
    if (verdict === "absent") continue;
    next[scope] = landedEntry(entry, verdict);
    changed = true;
  }
  if (changed) store.setState({ entries: next });
}

function landedEntry<S extends FrozenSend, V>(
  entry: InFlight<S, V>,
  verdict: "valid" | "rejected",
): FrozenEntry<S, V> | undefined {
  if (verdict === "valid") return { state: "saved" };
  if (entry.state === "unknown" && entry.hidden) return undefined;
  return { state: "refused", message: ledgerErrorMessage(new LedgerError("fact_rejected")) };
}

/** Persisted in-flight and unknown writes; a reload turns `sending` into `unknown`. */
export function createFrozenStore<S extends FrozenSend, V>(name: string, landing: Landing): FrozenStore<S, V> {
  const storage = browserStorage();
  const prefix = `${KEY_PREFIX}v1:${name}:${getSupabaseStorageNamespace()}:`;
  const persist = failureReporter(`frozen-attempts:${name}`);
  const entries: EntryMap<S, V> = {};
  if (storage !== undefined) {
    for (const key of storageKeys(storage)) {
      if (!key.startsWith(prefix)) continue;
      const entry = decodeEntry<S, V>(storage.getItem(key));
      if (entry === undefined) persist(() => storage.removeItem(key));
      else entries[key.slice(prefix.length)] = entry;
    }
  }
  const store = create<FrozenState<S, V>>()(() => ({ entries }));
  store.subscribe((state, previous) => {
    if (storage === undefined) return;
    for (const scope of new Set([...Object.keys(previous.entries), ...Object.keys(state.entries)])) {
      const entry = state.entries[scope];
      if (entry === previous.entries[scope]) continue;
      const key = `${prefix}${scope}`;
      if (isInFlight(entry)) persist(() => storage.setItem(key, encodeEntry(entry)));
      else persist(() => storage.removeItem(key));
    }
  });
  registrations.add({
    clear: () => store.setState({ entries: {} }),
    settle: (groupId, ledger) => settleStore(store, groupId, ledger, landing),
  });
  return store;
}

export function useFrozenEntry<S extends FrozenSend, V>(
  store: FrozenStore<S, V>,
  scope: string | null,
): FrozenEntry<S, V> | undefined {
  return store((state) => {
    if (scope === null) return undefined;
    const entry = state.entries[scope];
    return entry?.state === "unknown" && entry.hidden ? undefined : entry;
  });
}

export function setFrozenEntry<S extends FrozenSend, V>(
  store: FrozenStore<S, V>,
  scope: string,
  entry: FrozenEntry<S, V>,
): void {
  store.setState((state) => ({ entries: { ...state.entries, [scope]: entry } }));
}

export function clearSettledFrozenEntry<S extends FrozenSend, V>(store: FrozenStore<S, V>, scope: string | null): void {
  if (scope === null) return;
  store.setState((state) => {
    const entry = state.entries[scope];
    if (entry?.state !== "saved" && entry?.state !== "refused") return state;
    return { entries: { ...state.entries, [scope]: undefined } };
  });
}

export function discardFrozenEntry<S extends FrozenSend, V>(store: FrozenStore<S, V>, scope: string | null): void {
  if (scope === null) return;
  store.setState((state) => {
    const entry = state.entries[scope];
    if (entry === undefined || entry.state === "sending") return state;
    if (entry.state === "unknown") return { entries: { ...state.entries, [scope]: { ...entry, hidden: true } } };
    return { entries: { ...state.entries, [scope]: undefined } };
  });
}

export async function sendFrozenAttempt<S extends FrozenSend, V, A>({
  store,
  scope,
  attempt,
  view,
  send,
}: {
  store: FrozenStore<S, V>;
  scope: string;
  attempt: FrozenAttempt<S>;
  view: V;
  send: (attempt: FrozenAttempt<S>) => Promise<A>;
}): Promise<FrozenOutcome<A>> {
  const pending: FrozenEntry<S, V> = { state: "sending", attempt, view };
  setFrozenEntry(store, scope, pending);
  const deadline = Promise.withResolvers<never>();
  // Past the deadline the write is unknown, not refused: a refusal would mint a new id that could duplicate a late landing.
  const timer = setTimeout(deadline.reject, WRITE_DEADLINE_MS, new LedgerError("write_unconfirmed"));
  try {
    const ack = await Promise.race([send(attempt), deadline.promise]);
    if (store.getState().entries[scope] !== pending) return { kind: "unresolved" };
    setFrozenEntry(store, scope, { state: "saved" });
    return { kind: "saved", ack };
  } catch (error) {
    if (store.getState().entries[scope] !== pending) return { kind: "unresolved" };
    if (isUnknownOutcome(error)) {
      setFrozenEntry(store, scope, { state: "unknown", attempt, view, hidden: false });
      return { kind: "unknown" };
    }
    const message = ledgerErrorMessage(error);
    setFrozenEntry(store, scope, { state: "refused", message });
    return { kind: "refused", message };
  } finally {
    clearTimeout(timer);
  }
}

/** A verified ledger that holds a frozen write's id means it landed: settle it, never resend. */
export function settleFrozenAttempts(groupId: string, ledger: GroupLedgerState): void {
  for (const registration of registrations) registration.settle(groupId, ledger);
}

/** Sign-out and account switch: clears every store, including ones this session never loaded. */
export function clearFrozenAttempts(): void {
  for (const registration of registrations) registration.clear();
  const storage = browserStorage();
  if (storage === undefined) return;
  const namespace = getSupabaseStorageNamespace();
  const persist = failureReporter("frozen-attempts:clear");
  for (const key of storageKeys(storage)) {
    if (key.startsWith(KEY_PREFIX) && isInNamespace(key, namespace)) persist(() => storage.removeItem(key));
  }
}
