import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { isUnknownOutcome, LedgerError, ledgerErrorMessage } from "./errors";

export type FrozenSend = { groupId: string };

export type FrozenAttempt<S extends FrozenSend> = { clientId: string; sent: S };

export type FrozenEntry<S extends FrozenSend, V> =
  | { state: "sending"; attempt: FrozenAttempt<S>; view: V }
  | { state: "unknown"; attempt: FrozenAttempt<S>; view: V }
  | { state: "saved" }
  | { state: "refused"; message: string };

type EntryMap<S extends FrozenSend, V> = Record<string, FrozenEntry<S, V> | undefined>;

type FrozenState<S extends FrozenSend, V> = { entries: EntryMap<S, V> };

export type FrozenStore<S extends FrozenSend, V> = UseBoundStore<StoreApi<FrozenState<S, V>>>;

export type FrozenOutcome<A> =
  | { kind: "saved"; ack: A }
  | { kind: "refused"; message: string }
  | { kind: "unknown" }
  | { kind: "unresolved" };

type Landed = (ledger: GroupLedgerState, clientId: string) => boolean;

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

function unsettled<S extends FrozenSend, V>(entries: EntryMap<S, V>): EntryMap<S, V> {
  const kept: EntryMap<S, V> = {};
  for (const [scope, entry] of Object.entries(entries)) {
    if (entry?.state === "sending" || entry?.state === "unknown") kept[scope] = entry;
  }
  return kept;
}

function restored<S extends FrozenSend, V>(entries: EntryMap<S, V>): EntryMap<S, V> {
  const kept: EntryMap<S, V> = {};
  for (const [scope, entry] of Object.entries(entries)) {
    if (entry?.state === "sending") kept[scope] = { state: "unknown", attempt: entry.attempt, view: entry.view };
    if (entry?.state === "unknown") kept[scope] = entry;
  }
  return kept;
}

function settleStore<S extends FrozenSend, V>(
  store: FrozenStore<S, V>,
  groupId: string,
  ledger: GroupLedgerState,
  landed: Landed,
): void {
  const { entries } = store.getState();
  const scopes = Object.keys(entries).filter((scope) => {
    const entry = entries[scope];
    return (entry?.state === "sending" || entry?.state === "unknown")
      && entry.attempt.sent.groupId === groupId
      && landed(ledger, entry.attempt.clientId);
  });
  if (scopes.length === 0) return;
  const next = { ...entries };
  for (const scope of scopes) next[scope] = { state: "saved" };
  store.setState({ entries: next });
}

/** Persisted in-flight and unknown writes; a reload turns `sending` into `unknown`. */
export function createFrozenStore<S extends FrozenSend, V>(name: string, landed: Landed): FrozenStore<S, V> {
  const empty = (): FrozenState<S, V> => ({ entries: {} });
  const store = create<FrozenState<S, V>>()(
    persist(empty, {
      name: `${KEY_PREFIX}${name}:${getSupabaseStorageNamespace()}`,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ entries: unsettled(state.entries) }),
      migrate: empty,
      merge: (persistedState, currentState) => ({
        ...currentState,
        entries: restored((persistedState as FrozenState<S, V>).entries),
      }),
    }),
  );
  registrations.add({
    clear: () => store.setState({ entries: {} }),
    settle: (groupId, ledger) => settleStore(store, groupId, ledger, landed),
  });
  return store;
}

export function useFrozenEntry<S extends FrozenSend, V>(
  store: FrozenStore<S, V>,
  scope: string | null,
): FrozenEntry<S, V> | undefined {
  return store((state) => (scope === null ? undefined : state.entries[scope]));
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
      setFrozenEntry(store, scope, { state: "unknown", attempt, view });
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
  const suffix = `:${getSupabaseStorageNamespace()}`;
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(KEY_PREFIX) && key.endsWith(suffix)) localStorage.removeItem(key);
  }
}
