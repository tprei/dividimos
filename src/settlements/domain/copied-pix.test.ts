import { describe, expect, it } from "vitest";
import { debtAwaitingPix, stillWorthAsking, type CopiedPix } from "./copied-pix";
import type { DebtRow } from "@/groups/domain/debts";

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
    expect(debtAwaitingPix([debt("bia"), debt("caio")], copies, "me", {})?.debt.counterpartyId).toBe("caio");
  });

  it("stays quiet when nothing is owed to that person in that group", () => {
    expect(debtAwaitingPix([debt("caio", { direction: "owed" })], [copy("caio")], "me", {})).toBeNull();
    expect(debtAwaitingPix([debt("caio", { groupId: "g2" })], [copy("caio")], "me", {})).toBeNull();
    expect(debtAwaitingPix([debt("caio", { counterpartyDeparted: true })], [copy("caio")], "me", {})).toBeNull();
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
    expect(debtAwaitingPix([debt("caio")], [copy("caio")], "me", { g1: { settlements: [paid] } })).toBeNull();
    const before = { ...paid, createdAt: new Date(NOW - 2 * 3_600_000).toISOString() };
    expect(
      debtAwaitingPix([debt("caio")], [copy("caio")], "me", { g1: { settlements: [before] } })?.copy.counterpartyId,
    ).toBe("caio");
  });
});

it("stops asking after three days", () => {
  expect(stillWorthAsking([copy("a", 71), copy("b", 73)], NOW).map((kept) => kept.counterpartyId)).toEqual(["a"]);
});
