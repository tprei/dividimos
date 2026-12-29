import { describe, expect, it } from "vitest";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Participant } from "@/ledger/domain/expense-record";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { balance, member, snapshot } from "@/test/store-fixtures";
import { billPaymentState, billSide } from "./bill-payment";

const ME = "user-1";
const BILLED_AT = "2026-09-01T12:00:00Z";

function person(id: string, paidCents: number, shareCents: number): Participant {
  return {
    participantIndex: 0,
    kind: "user",
    paidCents,
    shareCents,
    user: { id, handle: `${id}-handle`, name: `User ${id}`, avatarUrl: null, isBot: false },
    guest: null,
  };
}

function guest(id: string, paidCents: number, shareCents: number): Participant {
  return {
    participantIndex: 0,
    kind: "guest",
    paidCents,
    shareCents,
    user: null,
    guest: { id, displayName: "Lucas", claimedBy: null, claimLinkGeneration: 1 },
  };
}

const members = [member(ME, "accepted"), member("caio", "accepted"), member("bia", "accepted")];

const group = (...balances: BalanceRow[]) => snapshot("g1", { members, balances });

const caioPaid = [person("caio", 8400, 4200), person(ME, 0, 4200)];
const iPaid = [person(ME, 17334, 5778), person("caio", 0, 4444), person("bia", 0, 7112)];
const owesCaio = { direction: "owes" as const, parts: [{ userId: "caio", cents: 4200 }] };

function payment(fromId: string, toUserId: string, amountCents: number, createdAt: string): Settlement {
  return {
    id: "payment-1",
    operationId: "operation-1",
    groupId: "g1",
    fromKind: "user",
    fromId,
    toUserId,
    amountCents,
    status: "confirmed",
    createdBy: fromId,
    createdAt,
    confirmedAt: createdAt,
    voidedAt: null,
    voidedBy: null,
  };
}

function caioDebt(amountCents: number) {
  return {
    groupId: "g1",
    groupName: "Group g1",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId: "caio",
    counterpartyName: "User caio",
    counterpartyHandle: "caio-handle",
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents,
    direction: "owes",
  };
}

describe("billSide", () => {
  it("takes my part of the bill to the one who paid it", () => {
    expect(billSide(caioPaid, ME, members)).toEqual(owesCaio);
  });

  it("lists what each person owes me on a bill I paid", () => {
    expect(billSide(iPaid, ME, members)).toEqual({
      direction: "owed",
      parts: [{ userId: "caio", cents: 4444 }, { userId: "bia", cents: 7112 }],
    });
  });

  it("names nobody to pay when two people paid the bill", () => {
    const participants = [person("caio", 5000, 3000), person("bia", 4000, 3000), person(ME, 0, 3000)];
    expect(billSide(participants, ME, members)).toEqual({ direction: "owes", parts: null });
  });

  it.each([
    ["a guest without an account", guest("guest-1", 0, 7112), members],
    ["someone who left the group", person("bia", 0, 7112), [member(ME, "accepted"), member("caio", "accepted")]],
  ])("leaves out %s among the people who owe me", (_who, other, current) => {
    const participants = [person(ME, 17334, 5778), person("caio", 0, 4444), other];
    expect(billSide(participants, ME, current)).toEqual({ direction: "owed", parts: [{ userId: "caio", cents: 4444 }] });
  });

  it("is nothing when nobody who owes me can be charged", () => {
    const participants = [person(ME, 11556, 4444), guest("guest-1", 0, 7112)];
    expect(billSide(participants, ME, members)).toBeNull();
  });

  it.each([
    ["I paid exactly my part", [person(ME, 4200, 4200), person("caio", 4200, 4200)]],
    ["I am not on the bill", [person("caio", 8400, 4200), person("bia", 0, 4200)]],
  ])("is nothing when %s", (_why, participants) => {
    expect(billSide(participants, ME, members)).toBeNull();
  });

  it("nets the two entries of a person who paid and consumed", () => {
    const participants = [
      person("caio", 8400, 0),
      person("caio", 0, 4200),
      person(ME, 1000, 0),
      person(ME, 0, 5200),
    ];
    expect(billSide(participants, ME, members)).toEqual(owesCaio);
  });
});

describe("billPaymentState", () => {
  it.each([
    ["exactly the bill part", 4200],
    ["more than the bill part", 10000],
  ])("opens the bill part when the group balance is %s", (_why, cents) => {
    const state = billPaymentState(group(balance(ME, -cents), balance("caio", cents)), ME, BILLED_AT, owesCaio);
    expect(state).toEqual({ kind: "open", direction: "owes", debts: [caioDebt(4200)] });
  });

  it("sends to the group instead of offering an amount already paid since the bill", () => {
    const settlements = [payment(ME, "caio", 4200, "2026-09-02T12:00:00Z")];
    const state = billPaymentState(
      { ...group(balance(ME, -5800), balance("caio", 5800)), settlements },
      ME,
      BILLED_AT,
      owesCaio,
    );
    expect(state).toEqual({ kind: "group" });
  });

  it.each([
    ["before the bill", payment(ME, "caio", 4200, "2026-08-31T12:00:00Z")],
    ["of another amount", payment(ME, "caio", 3000, "2026-09-02T12:00:00Z")],
    ["the other way around", payment("caio", ME, 4200, "2026-09-02T12:00:00Z")],
    ["to somebody else", payment(ME, "bia", 4200, "2026-09-02T12:00:00Z")],
  ])("still offers the bill part after a payment %s", (_when, settlement) => {
    const state = billPaymentState(
      { ...group(balance(ME, -5800), balance("caio", 5800)), settlements: [settlement] },
      ME,
      BILLED_AT,
      owesCaio,
    );
    expect(state).toEqual({ kind: "open", direction: "owes", debts: [caioDebt(4200)] });
  });

  it("stops charging only the person who already paid their part", () => {
    const state = billPaymentState(
      {
        ...group(balance(ME, 15000), balance("bia", -10000), balance("caio", -5000)),
        settlements: [payment("bia", ME, 7112, "2026-09-02T12:00:00Z")],
      },
      ME,
      BILLED_AT,
      { direction: "owed", parts: [{ userId: "caio", cents: 4444 }, { userId: "bia", cents: 7112 }] },
    );
    if (state.kind !== "open") expect.fail(`expected open, got ${state.kind}`);
    expect(state.debts.map(({ counterpartyId, amountCents }) => [counterpartyId, amountCents])).toEqual([["caio", 4444]]);
  });

  it("sends to the group when less than the bill part is open", () => {
    const state = billPaymentState(group(balance(ME, -3000), balance("caio", 3000)), ME, BILLED_AT, owesCaio);
    expect(state).toEqual({ kind: "group" });
  });

  it("sends to the group when I owe somebody else instead", () => {
    const state = billPaymentState(group(balance(ME, -5000), balance("bia", 5000)), ME, BILLED_AT, owesCaio);
    expect(state).toEqual({ kind: "group" });
  });

  it("is even when nothing is open anywhere", () => {
    expect(billPaymentState(group(), ME, BILLED_AT, owesCaio)).toEqual({ kind: "even" });
  });

  it("is even on a bill several people paid once my balance is zero", () => {
    expect(billPaymentState(group(), ME, BILLED_AT, { direction: "owes", parts: null })).toEqual({ kind: "even" });
  });

  it.each([
    [50, "group"],
    [49, "open"],
  ])("with %i payments between other people since the bill is %s", (count, kind) => {
    const settlements = Array.from({ length: count }, () => payment("bia", "dudu", 100, "2026-09-02T12:00:00Z"));
    const snapshot = { ...group(balance(ME, -4200), balance("caio", 4200)), settlements };
    expect(billPaymentState(snapshot, ME, BILLED_AT, owesCaio).kind).toBe(kind);
  });

  it("sends to the group when several people paid the bill", () => {
    const state = billPaymentState(group(balance(ME, -3000), balance("caio", 3000)), ME, BILLED_AT, {
      direction: "owes",
      parts: null,
    });
    expect(state).toEqual({ kind: "group" });
  });

  it("offers everyone who owes me their own part, the largest first", () => {
    const state = billPaymentState(
      group(balance(ME, 15000), balance("bia", -10000), balance("caio", -5000)),
      ME,
      BILLED_AT,
      { direction: "owed", parts: [{ userId: "caio", cents: 4444 }, { userId: "bia", cents: 7112 }] },
    );
    if (state.kind !== "open") expect.fail(`expected open, got ${state.kind}`);
    expect(state.debts.map(({ counterpartyId, amountCents, direction }) => [counterpartyId, amountCents, direction])).toEqual([
      ["bia", 7112, "owed"],
      ["caio", 4444, "owed"],
    ]);
  });
});
