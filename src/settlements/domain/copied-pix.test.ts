import { describe, expect, it } from "vitest";
import {
  copiedBillScope,
  debtAwaitingPix,
  stillWorthAsking,
  withCopy,
  withoutCopy,
  type CopiedPix,
} from "./copied-pix";
import type { DebtRow } from "@/groups/domain/debts";
import { balance, member, READY, snapshot } from "@/test/store-fixtures";

const NOW = Date.parse("2026-12-23T12:00:00Z");

function copy(counterpartyId: string, hoursAgo = 1): CopiedPix {
  return { groupId: "g1", counterpartyId, copiedAt: new Date(NOW - hoursAgo * 3_600_000).toISOString() };
}

function debt(counterpartyId: string, over: Partial<DebtRow> = {}): DebtRow {
  return {
    groupId: "g1",
    groupName: "Paraty",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId,
    counterpartyName: "Caio Lima",
    counterpartyHandle: "caio",
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents: 1000,
    direction: "owes",
    ...over,
  };
}

describe("debtAwaitingPix", () => {
  it("asks about the newest copy whose debt is still open", () => {
    const copies = [copy("settled"), copy("caio"), copy("bia")];
    expect(debtAwaitingPix([debt("bia"), debt("caio")], copies, "me", {}, {})?.debt.counterpartyId).toBe("caio");
  });

  it("stays quiet when nothing is owed to that person in that group", () => {
    expect(debtAwaitingPix([debt("caio", { direction: "owed" })], [copy("caio")], "me", {}, {})).toBeNull();
    expect(debtAwaitingPix([debt("caio", { groupId: "g2" })], [copy("caio")], "me", {}, {})).toBeNull();
    expect(debtAwaitingPix([debt("caio", { counterpartyDeparted: true })], [copy("caio")], "me", {}, {})).toBeNull();
  });

  it("forgets a copy once a payment to that person was recorded after it, whoever recorded it", () => {
    const paid = {
      id: "s1",
      operationId: "s1",
      groupId: "g1",
      fromKind: "user" as const,
      fromId: "me",
      toUserId: "caio",
      amountCents: 400,
      status: "confirmed" as const,
      createdBy: "caio",
      createdAt: new Date(NOW).toISOString(),
      confirmedAt: new Date(NOW).toISOString(),
      voidedAt: null,
      voidedBy: null,
    };
    const groups = { g1: snapshot("g1", { settlements: [paid] }) };
    expect(debtAwaitingPix([debt("caio")], [copy("caio")], "me", groups, {})).toBeNull();
    const before = { ...paid, createdAt: new Date(NOW - 2 * 3_600_000).toISOString() };
    expect(
      debtAwaitingPix([debt("caio")], [copy("caio")], "me", { g1: snapshot("g1", { settlements: [before] }) }, {})?.copy
        .counterpartyId,
    ).toBe("caio");
  });
});

describe("a copy made from a bill", () => {
  const billA = { ...copy("caio"), billExpenseId: "bill-a" };
  const billB = { ...copy("caio"), billExpenseId: "bill-b" };

  function paid(expenseId: string | null) {
    return {
      id: `p-${expenseId}`,
      expenseId,
      fromId: "me",
      toUserId: "caio",
      amountCents: 4200,
      createdAt: new Date(NOW).toISOString(),
    };
  }

  it.each([
    ["linked to its bill", "bill-a", null],
    ["linked to no bill", null, null],
    ["linked to another bill", "bill-b", "caio"],
  ])("is answered or not by a payment %s", (_what, expenseId, stillAsked) => {
    const groups = {
      g1: snapshot("g1", {
        members: [member("caio", "accepted")],
        balances: [balance("me", -10000), balance("caio", 10000)],
        payments: [paid(expenseId)],
      }),
    };
    expect(debtAwaitingPix([], [billA], "me", groups, { g1: READY })?.copy.counterpartyId ?? null).toBe(stillAsked);
  });

  it("is answered by a linked payment that was not counted at the copy, whatever its time", () => {
    const earlier = { ...paid("bill-a"), createdAt: new Date(NOW - 5 * 3_600_000).toISOString() };
    const opened = { ...billA, cents: 4200 };
    expect(copiedBillScope({ ...opened, countedIds: [] }, "me", [earlier]).cents).toBe(0);
    expect(copiedBillScope({ ...opened, countedIds: ["p-bill-a"] }, "me", [earlier]).cents).toBe(4200);
  });

  it("is kept beside the copy of another bill and leaves only with its own payment", () => {
    const both = withCopy(withCopy([], billA), billB);
    expect(both).toEqual([billB, billA]);
    expect(withoutCopy(both, "g1", "caio", "bill-b")).toEqual([billA]);
    expect(withoutCopy(both, "g1", "caio")).toEqual([]);
  });

  it("asks nothing more of the bill once a payment answers it, and names that payment", () => {
    const opened = { ...billA, cents: 4200 };
    expect(copiedBillScope(opened, "me", [paid("bill-b")])).toEqual({
      expenseId: "bill-a",
      cents: 4200,
      copiedCents: 4200,
      counted: [],
    });
    expect(copiedBillScope(opened, "me", [paid(null)])).toEqual({
      expenseId: "bill-a",
      cents: 0,
      copiedCents: 4200,
      counted: [{ id: "p-null", cents: 4200 }],
    });
  });
});

it("stops asking after three days", () => {
  expect(stillWorthAsking([copy("a", 71), copy("b", 73)], NOW).map((kept) => kept.counterpartyId)).toEqual(["a"]);
});
