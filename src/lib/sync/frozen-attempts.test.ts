// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";

type Payment = { groupId: string; amountCents: number };
type View = { label: string };

const scope = "user-1:group-1";
const attempt = { clientId: "op-1", sent: { groupId: "group-1", amountCents: 3000 } };
const view: View = { label: "Ana" };

function settlementLanded(ledger: GroupLedgerState, clientId: string): boolean {
  return ledger.settlements.has(clientId);
}

function storageKey(name: string): string {
  return `dividimos-frozen-${name}:${getSupabaseStorageNamespace()}`;
}

async function loadFrozenAttempts() {
  // Fresh module instance: re-hydrates persisted stores like an app reload. A static import would reuse the live one.
  vi.resetModules();
  return import("./frozen-attempts");
}

function ledgerSettling(...settlementIds: string[]): GroupLedgerState {
  const ledger = emptyGroupLedgerState("group-1");
  for (const settlementId of settlementIds) {
    ledger.settlements.set(settlementId, {
      seq: 1, settlementId, operationId: settlementId, fromKind: "user", fromId: "user-1",
      toUserId: "user-2", authorId: "user-1", amountCents: 3000, allowOverpay: false,
      createdAt: "2026-01-10T00:00:00.000Z", valid: true, reason: null,
      voided: false, voidSeq: null, voidedAt: null, voidedBy: null,
    });
  }
  return ledger;
}

describe("frozen attempt store", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("restores a write that was in flight at reload as unknown", async () => {
    const first = await loadFrozenAttempts();
    const store = first.createFrozenStore<Payment, View>("payments", settlementLanded);
    first.setFrozenEntry(store, scope, { state: "sending", attempt, view });

    const reloaded = await loadFrozenAttempts();
    const restored = reloaded.createFrozenStore<Payment, View>("payments", settlementLanded);
    expect(restored.getState().entries[scope]).toEqual({ state: "unknown", attempt, view });
  });

  it("discards persisted entries written by another version", async () => {
    localStorage.setItem(
      storageKey("payments"),
      JSON.stringify({ state: { entries: { [scope]: { state: "unknown", attempt, view } } }, version: 0 }),
    );

    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanded);
    expect(store.getState().entries).toEqual({});
  });

  it("saves only unsettled writes of the settled group that the verified ledger holds", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanded);
    const otherGroup = { clientId: "op-2", sent: { groupId: "group-2", amountCents: 3000 } };
    const notLanded = { clientId: "op-3", sent: { groupId: "group-1", amountCents: 3000 } };
    frozen.setFrozenEntry(store, "user-1:group-1", { state: "unknown", attempt, view });
    frozen.setFrozenEntry(store, "user-1:group-2", { state: "unknown", attempt: otherGroup, view });
    frozen.setFrozenEntry(store, "user-2:group-1", { state: "unknown", attempt: notLanded, view });

    frozen.settleFrozenAttempts("group-1", ledgerSettling("op-1", "op-2"));

    expect(store.getState().entries["user-1:group-1"]).toEqual({ state: "saved" });
    expect(store.getState().entries["user-1:group-2"]).toEqual({ state: "unknown", attempt: otherGroup, view });
    expect(store.getState().entries["user-2:group-1"]).toEqual({ state: "unknown", attempt: notLanded, view });
  });

  it("clears every store's entries, including keys this session never loaded", async () => {
    const frozen = await loadFrozenAttempts();
    const store = frozen.createFrozenStore<Payment, View>("payments", settlementLanded);
    frozen.setFrozenEntry(store, scope, { state: "unknown", attempt, view });
    localStorage.setItem(storageKey("never-loaded"), JSON.stringify({ state: { entries: {} }, version: 1 }));

    frozen.clearFrozenAttempts();

    expect(store.getState().entries).toEqual({});
    expect(localStorage.getItem(storageKey("payments"))).toBeNull();
    expect(localStorage.getItem(storageKey("never-loaded"))).toBeNull();
  });
});
