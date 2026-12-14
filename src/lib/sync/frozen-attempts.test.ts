// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { LedgerError, ledgerErrorMessage } from "./errors";
import type { FrozenLanding } from "./frozen-attempts";

type Payment = { groupId: string; amountCents: number };
type View = { label: string };

const scope = "user-1:group-1";
const attempt = { clientId: "op-1", sent: { groupId: "group-1", amountCents: 3000 } };
const view: View = { label: "Ana" };

function settlementLanding(ledger: GroupLedgerState, clientId: string): FrozenLanding {
  const settlement = ledger.settlements.get(clientId);
  if (settlement === undefined) return "absent";
  return settlement.valid ? "valid" : "rejected";
}

function storageKey(name: string, scope: string): string {
  return `dividimos-frozen-v1:${name}:${getSupabaseStorageNamespace()}:${scope}`;
}

async function loadFrozenAttempts() {
  // Fresh module instance: re-hydrates persisted stores like an app reload. A static import would reuse the live one.
  vi.resetModules();
  return import("./frozen-attempts");
}

function ledgerWith(verdicts: Record<string, boolean>): GroupLedgerState {
  const ledger = emptyGroupLedgerState("group-1");
  for (const [settlementId, valid] of Object.entries(verdicts)) {
    ledger.settlements.set(settlementId, {
      seq: 1, settlementId, operationId: settlementId, fromKind: "user", fromId: "user-1",
      toUserId: "user-2", authorId: "user-1", amountCents: 3000, allowOverpay: false,
      createdAt: "2026-01-10T00:00:00.000Z", valid, reason: valid ? null : "settlement_overpay",
      voided: false, voidSeq: null, voidedAt: null, voidedBy: null,
    });
  }
  return ledger;
}

describe("frozen attempt store", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("restores a write that was in flight at reload as unknown", async () => {
    const first = await loadFrozenAttempts();
    const store = first.createFrozenStore<Payment, View>("payments", settlementLanding);
    first.setFrozenEntry(store, scope, { state: "sending", attempt, view });

    const reloaded = await loadFrozenAttempts();
    const restored = reloaded.createFrozenStore<Payment, View>("payments", settlementLanding);
    expect(restored.getState().entries[scope]).toEqual({ state: "unknown", attempt, view, hidden: false });
  });

  it("hides a discarded unknown write from the screen after a reload", async () => {
    const first = await loadFrozenAttempts();
    const store = first.createFrozenStore<Payment, View>("payments", settlementLanding);
    first.setFrozenEntry(store, scope, { state: "unknown", attempt, view, hidden: true });

    const reloaded = await loadFrozenAttempts();
    const restored = reloaded.createFrozenStore<Payment, View>("payments", settlementLanding);
    expect(restored.getState().entries[scope]).toEqual({ state: "unknown", attempt, view, hidden: true });
    const { result } = renderHook(() => reloaded.useFrozenEntry(restored, scope));
    expect(result.current).toBeUndefined();
  });

  it("removes persisted entries that cannot be decoded", async () => {
    const otherScope = "user-1:group-2";
    localStorage.setItem(storageKey("payments", scope), "{not json");
    localStorage.setItem(storageKey("payments", otherScope), JSON.stringify({ attempt: { clientId: "op-2" }, view }));

    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    expect(store.getState().entries).toEqual({});
    expect(localStorage.getItem(storageKey("payments", scope))).toBeNull();
    expect(localStorage.getItem(storageKey("payments", otherScope))).toBeNull();
  });

  it("saves only unsettled writes of the settled group that the verified ledger holds", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    const otherGroup = { clientId: "op-2", sent: { groupId: "group-2", amountCents: 3000 } };
    const notLanded = { clientId: "op-3", sent: { groupId: "group-1", amountCents: 3000 } };
    frozen.setFrozenEntry(store, "user-1:group-1", { state: "unknown", attempt, view, hidden: false });
    frozen.setFrozenEntry(store, "user-1:group-2", { state: "unknown", attempt: otherGroup, view, hidden: false });
    frozen.setFrozenEntry(store, "user-2:group-1", { state: "unknown", attempt: notLanded, view, hidden: false });

    frozen.settleFrozenAttempts("group-1", ledgerWith({ "op-1": true, "op-2": true }));

    expect(store.getState().entries["user-1:group-1"]).toEqual({ state: "saved" });
    expect(store.getState().entries["user-1:group-2"]).toEqual({
      state: "unknown",
      attempt: otherGroup,
      view,
      hidden: false,
    });
    expect(store.getState().entries["user-2:group-1"]).toEqual({
      state: "unknown",
      attempt: notLanded,
      view,
      hidden: false,
    });
  });

  it("settles a write the verified ledger rejected as refused", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    frozen.setFrozenEntry(store, scope, { state: "unknown", attempt, view, hidden: false });

    frozen.settleFrozenAttempts("group-1", ledgerWith({ "op-1": false }));

    expect(store.getState().entries[scope]).toEqual({
      state: "refused",
      message: ledgerErrorMessage(new LedgerError("fact_rejected")),
    });
  });

  it("drops a discarded write that the verified ledger rejected", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    frozen.setFrozenEntry(store, scope, { state: "unknown", attempt, view, hidden: true });

    frozen.settleFrozenAttempts("group-1", ledgerWith({ "op-1": false }));

    expect(store.getState().entries[scope]).toBeUndefined();
  });

  it("keeps the writes of two store instances that both persist", async () => {
    const first = await loadFrozenAttempts();
    const firstStore = first.createFrozenStore<Payment, View>("payments", settlementLanding);
    const second = await loadFrozenAttempts();
    const secondStore = second.createFrozenStore<Payment, View>("payments", settlementLanding);
    const otherGroup = { clientId: "op-2", sent: { groupId: "group-2", amountCents: 3000 } };
    first.setFrozenEntry(firstStore, scope, { state: "unknown", attempt, view, hidden: false });
    second.setFrozenEntry(secondStore, "user-1:group-2", { state: "unknown", attempt: otherGroup, view, hidden: false });

    const reloaded = await loadFrozenAttempts();
    const restored = reloaded.createFrozenStore<Payment, View>("payments", settlementLanding);
    expect(restored.getState().entries).toEqual({
      [scope]: { state: "unknown", attempt, view, hidden: false },
      "user-1:group-2": { state: "unknown", attempt: otherGroup, view, hidden: false },
    });
  });

  it("settles a sent write when storage rejects the write", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    const outcome = await frozen.sendFrozenAttempt({ store, scope, attempt, view, send: async () => "ack" });

    expect(outcome).toEqual({ kind: "saved", ack: "ack" });
    expect(store.getState().entries[scope]).toEqual({ state: "saved" });
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("clears every store's entries, including keys this session never loaded", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanding);
    frozen.setFrozenEntry(store, scope, { state: "unknown", attempt, view, hidden: false });
    localStorage.setItem(storageKey("never-loaded", scope), JSON.stringify({ attempt, view, hidden: false }));

    frozen.clearFrozenAttempts();

    expect(store.getState().entries).toEqual({});
    expect(localStorage.getItem(storageKey("payments", scope))).toBeNull();
    expect(localStorage.getItem(storageKey("never-loaded", scope))).toBeNull();
  });
});
