import { describe, it, expect } from "vitest";
import { transfersFromBalances } from "./transfers";
import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import { balance, guestBalance } from "@/test/store-fixtures";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function netConservation(balances: readonly BalanceRow[], transfers: readonly Transfer[]): boolean {
  const transferNet = new Map<string, number>();
  for (const t of transfers) {
    transferNet.set(t.fromId, (transferNet.get(t.fromId) ?? 0) - t.amountCents);
    transferNet.set(t.toId, (transferNet.get(t.toId) ?? 0) + t.amountCents);
  }
  for (const b of balances) {
    const fromTransfers = transferNet.get(b.participantId) ?? 0;
    if (fromTransfers !== b.netCents) {
      return false;
    }
  }
  return true;
}

describe("transfersFromBalances", () => {
  it("returns empty array for empty or zero-only balances", () => {
    expect(transfersFromBalances([])).toEqual([]);
    expect(
      transfersFromBalances([
        { kind: "user", participantId: "u1", netCents: 0 },
        { kind: "guest", participantId: "g1", netCents: 0 },
      ]),
    ).toEqual([]);
  });

  it("handles a single debtor and creditor", () => {
    const balances: BalanceRow[] = [balance("u-debtor", -500), balance("u-creditor", 500)];
    expect(transfersFromBalances(balances)).toEqual([
      {
        fromKind: "user",
        fromId: "u-debtor",
        toId: "u-creditor",
        amountCents: 500,
      },
    ]);
  });

  it("preserves guest kind on fromKind when a guest is debtor", () => {
    const balances: BalanceRow[] = [guestBalance("g-debtor", -300), balance("u-creditor", 300)];
    expect(transfersFromBalances(balances)).toEqual([
      {
        fromKind: "guest",
        fromId: "g-debtor",
        toId: "u-creditor",
        amountCents: 300,
      },
    ]);
  });

  it("breaks debtor ties by participantId ascending", () => {
    const balances: BalanceRow[] = [balance("user-b", -100), balance("user-a", -100), balance("user-c", 200)];
    expect(transfersFromBalances(balances)).toEqual([
      { fromKind: "user", fromId: "user-a", toId: "user-c", amountCents: 100 },
      { fromKind: "user", fromId: "user-b", toId: "user-c", amountCents: 100 },
    ]);
  });

  it("breaks creditor ties by participantId ascending", () => {
    const balances: BalanceRow[] = [balance("user-d", -200), balance("user-z", 100), balance("user-y", 100)];
    expect(transfersFromBalances(balances)).toEqual([
      { fromKind: "user", fromId: "user-d", toId: "user-y", amountCents: 100 },
      { fromKind: "user", fromId: "user-d", toId: "user-z", amountCents: 100 },
    ]);
  });

  it("advances both pointers when debtor and creditor match exactly", () => {
    const balances: BalanceRow[] = [balance("d1", -100), balance("d2", -200), balance("c1", 100), balance("c2", 200)];
    const transfers = transfersFromBalances(balances);
    expect(transfers).toHaveLength(2);
    expect(transfers).toEqual([
      { fromKind: "user", fromId: "d2", toId: "c2", amountCents: 200 },
      { fromKind: "user", fromId: "d1", toId: "c1", amountCents: 100 },
    ]);
  });

  it("conserves per-participant net across seeded random balances", () => {
    const rand = mulberry32(1337);
    for (let iteration = 0; iteration < 100; iteration++) {
      const k = 2 + Math.floor(rand() * 7);
      const nets: number[] = [];
      for (let i = 0; i < k - 1; i++) {
        nets.push(Math.floor(rand() * 20001) - 10000);
      }
      nets.push(-nets.reduce((sum, n) => sum + n, 0));

      const balances: BalanceRow[] = nets.map((netCents, i) => ({
        kind: rand() > 0.8 ? "guest" : "user",
        participantId: `p-${String(i).padStart(2, "0")}`,
        netCents,
      }));

      const transfers = transfersFromBalances(balances);
      expect(netConservation(balances, transfers)).toBe(true);

      const runAgain = transfersFromBalances(balances);
      expect(transfers).toEqual(runAgain);
    }
  });
});
