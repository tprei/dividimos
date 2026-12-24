import { beforeEach, describe, expect, it } from "vitest";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { balance, me, readyReads, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import { selectGuestReceiptCents, selectPairEdgeCents } from "@/settlements/application/amount-owed";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectPairEdgeCents", () => {
  it("returns the minimized edge amount in the requested direction", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }) },
      groupOrder: ["g1"],
    });

    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-1", "user-2")).toBe(500);
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-2", "user-1")).toBe(0);
  });

  it("returns 0 when a reroute dissolves the pair edge while the debt survives", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          balances: [
            balance("user-a", -50),
            balance("user-b", 150),
            balance("user-c", 50),
            balance("user-d", -150),
          ],
        }),
      },
      groupOrder: ["g1"],
    });

    // Greedy pairs D→B 150 and A→C 50; no A→B edge exists.
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-a", "user-b")).toBe(0);
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-d", "user-b")).toBe(150);
  });
});

describe("selectGuestReceiptCents", () => {
  const withEdge = snapshot("g1", {
    guests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
    balances: [
      { kind: "guest", participantId: "guest-1", netCents: -302 },
      balance("user-1", 302),
    ],
  });

  it("offers the live edge while the guest is still on the expense", () => {
    useAppStore.setState({ groups: { g1: withEdge }, ledgerRead: readyReads("g1") });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(302);
  });

  it("keeps the live edge while a receipt is in flight", () => {
    useAppStore.setState({
      groups: { g1: withEdge },
      ledgerRead: { g1: { kind: "ready", lastSeq: 1, pending: true } },
    });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(302);
  });

  it.each<[string, LedgerReadStatus]>([
    ["loading", { kind: "loading" }],
    ["stale", { kind: "stale", lastSeq: 1 }],
    ["locked", { kind: "locked", blockedAtSeq: 1 }],
    ["errored", { kind: "error", code: "network" }],
  ])("offers nothing while the money read is %s", (_, ledgerRead) => {
    useAppStore.setState({ groups: { g1: withEdge }, ledgerRead: { g1: ledgerRead } });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(0);
  });

  it("offers nothing once the guest has left the expense", () => {
    const left = snapshot("g1", {
      formerGuests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
      balances: withEdge.balances,
    });
    useAppStore.setState({ groups: { g1: left }, ledgerRead: readyReads("g1") });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(0);
  });
});
