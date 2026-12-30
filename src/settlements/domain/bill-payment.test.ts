import { describe, expect, it } from "vitest";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Participant } from "@/ledger/domain/expense-record";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { balance, member, snapshot } from "@/test/store-fixtures";
import { billPaymentState, billSide, type BillSide, type OwnBill } from "./bill-payment";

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
const owesCaio = { direction: "owes" as const, parts: [{ userId: "caio", cents: 4200 }], everyone: true };
const owedByMarinaAndBia = {
  direction: "owed" as const,
  parts: [
    { userId: ME, cents: 4200 },
    { userId: "bia", cents: 4200 },
  ],
  everyone: true,
};

const bill = (side: BillSide, meId = ME, expenseId = "bill-1"): OwnBill => ({
  meId,
  expenseId,
  billedAt: BILLED_AT,
  side,
});

function payment(
  expenseId: string | null,
  amountCents: number,
  fromId = ME,
  toUserId = "caio",
  createdAt = "2026-09-02T12:00:00Z",
): PaymentRecord {
  return { id: `${expenseId}:${fromId}:${amountCents}`, expenseId, fromId, toUserId, amountCents, createdAt };
}

const owing = (cents: number, payments: PaymentRecord[] = []) => ({
  ...group(balance(ME, -cents), balance("caio", cents)),
  payments,
});

const openAt = (amountCents: number, partPaid: { cents: number; totalCents: number } | null = null) => ({
  kind: "open",
  direction: "owes",
  debts: [caioDebt(amountCents)],
  partPaid,
});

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
      parts: [
        { userId: "caio", cents: 4444 },
        { userId: "bia", cents: 7112 },
      ],
      everyone: true,
    });
  });

  it("names nobody to pay when two people paid the bill", () => {
    const participants = [person("caio", 5000, 3000), person("bia", 4000, 3000), person(ME, 0, 3000)];
    expect(billSide(participants, ME, members)).toEqual({ direction: "owes", parts: null, everyone: true });
  });

  it.each([
    ["a guest without an account", guest("guest-1", 0, 7112), members],
    ["someone who left the group", person("bia", 0, 7112), [member(ME, "accepted"), member("caio", "accepted")]],
  ])("leaves out %s among the people who owe me", (_who, other, current) => {
    const participants = [person(ME, 17334, 5778), person("caio", 0, 4444), other];
    expect(billSide(participants, ME, current)).toEqual({
      direction: "owed",
      parts: [{ userId: "caio", cents: 4444 }],
      everyone: false,
    });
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
    const participants = [person("caio", 8400, 0), person("caio", 0, 4200), person(ME, 1000, 0), person(ME, 0, 5200)];
    expect(billSide(participants, ME, members)).toEqual(owesCaio);
  });
});

describe("billPaymentState", () => {
  it.each([
    ["exactly the bill part", 4200],
    ["more than the bill part", 10000],
  ])("opens the bill part when the group balance is %s", (_why, cents) => {
    expect(billPaymentState(owing(cents), bill(owesCaio))).toEqual(openAt(4200));
  });

  it("reads paid once a payment from this bill covers my part, whatever else is owed", () => {
    const state = billPaymentState(owing(5000, [payment("bill-1", 4200)]), bill(owesCaio));
    expect(state).toEqual({ kind: "paid", direction: "owes", cents: 4200, userId: "caio" });
  });

  it("reads paid to the one who is owed, naming the only debtor", () => {
    const side = { direction: "owed" as const, parts: [{ userId: ME, cents: 4200 }], everyone: true };
    const state = billPaymentState({ ...group(), payments: [payment("bill-1", 4200)] }, bill(side, "caio"));
    expect(state).toEqual({ kind: "paid", direction: "owed", cents: 4200, userId: ME });
  });

  it("names nobody once several debtors paid their parts", () => {
    const payments = [payment("bill-1", 4200), payment("bill-1", 4200, "bia")];
    const state = billPaymentState({ ...group(), payments }, bill(owedByMarinaAndBia, "caio"));
    expect(state).toEqual({ kind: "paid", direction: "owed", cents: 8400, userId: null });
  });

  it("asks for the other half after the first, with other debts to the same person", () => {
    const state = billPaymentState(owing(7900, [payment("bill-1", 2100)]), bill(owesCaio));
    expect(state).toEqual(openAt(2100, { cents: 2100, totalCents: 4200 }));
  });

  it("reads paid after the second half", () => {
    const payments = [payment("bill-1", 2100), payment("bill-1", 2100)];
    expect(billPaymentState(owing(5800, payments), bill(owesCaio)).kind).toBe("paid");
  });

  it("asks for what an edit added to a part already paid", () => {
    const side = { ...owesCaio, parts: [{ userId: "caio", cents: 5000 }] };
    const state = billPaymentState(owing(800, [payment("bill-1", 4200)]), bill(side));
    expect(state).toEqual(openAt(800, { cents: 4200, totalCents: 5000 }));
  });

  it("stays paid when an edit lowered the part", () => {
    const side = { ...owesCaio, parts: [{ userId: "caio", cents: 3000 }] };
    const state = billPaymentState({ ...group(), payments: [payment("bill-1", 4200)] }, bill(side));
    expect(state).toEqual({ kind: "paid", direction: "owes", cents: 3000, userId: "caio" });
  });

  it("keeps offering a second bill of the same amount with the same person", () => {
    const snapshot = owing(4200, [payment("bill-1", 4200)]);
    expect(billPaymentState(snapshot, bill(owesCaio)).kind).toBe("paid");
    expect(billPaymentState(snapshot, bill(owesCaio, ME, "bill-2"))).toEqual(openAt(4200));
  });

  it.each([
    ["the other way around", payment("bill-1", 4200, "caio", ME)],
    ["to somebody else", payment("bill-1", 4200, ME, "bia")],
  ])("does not count a payment of this bill made %s", (_how, other) => {
    expect(billPaymentState(owing(4200, [other]), bill(owesCaio))).toEqual(openAt(4200));
  });

  it.each([
    ["of the whole part", [payment(null, 4200)]],
    ["of exactly what is left", [payment("bill-1", 3000), payment(null, 1200)]],
  ])("sends to the group after an unlinked payment %s since the bill", (_what, payments) => {
    expect(billPaymentState(owing(5800, payments), bill(owesCaio))).toEqual({ kind: "group" });
  });

  it.each([
    ["before the bill", payment(null, 4200, ME, "caio", "2026-08-31T12:00:00Z")],
    ["of another amount", payment(null, 3000)],
    ["the other way around", payment(null, 4200, "caio", ME)],
    ["to somebody else", payment(null, 4200, ME, "bia")],
  ])("still offers the bill part after an unlinked payment %s", (_when, other) => {
    expect(billPaymentState(owing(5800, [other]), bill(owesCaio))).toEqual(openAt(4200));
  });

  it.each([
    ["nothing was paid from this bill", [], "open"],
    ["this bill's payment is the oldest", [payment("bill-1", 4200)], "paid"],
  ])("is not changed by 60 later payments between other people when %s", (_when, own, kind) => {
    const later = Array.from({ length: 60 }, () => payment(null, 100, "bia", "dudu", "2026-09-03T12:00:00Z"));
    expect(billPaymentState(owing(4200, [...own, ...later]), bill(owesCaio)).kind).toBe(kind);
  });

  it("stops charging only the person who already paid their part", () => {
    const snapshot = {
      ...group(balance("caio", 4200), balance("bia", -4200)),
      payments: [payment("bill-1", 4200)],
    };
    const state = billPaymentState(snapshot, bill(owedByMarinaAndBia, "caio"));
    if (state.kind !== "open") expect.fail(`expected open, got ${state.kind}`);
    expect(state.debts.map(({ counterpartyId, amountCents }) => [counterpartyId, amountCents])).toEqual([
      ["bia", 4200],
    ]);
  });

  it("never reads paid while a guest still owes on the bill", () => {
    const side = { direction: "owed" as const, parts: [{ userId: ME, cents: 4200 }], everyone: false };
    const snapshot = { ...group(balance("caio", 4200)), payments: [payment("bill-1", 4200)] };
    expect(billPaymentState(snapshot, bill(side, "caio"))).toEqual({ kind: "group" });
  });

  it("sends to the group when less than the bill part is open", () => {
    expect(billPaymentState(owing(3000), bill(owesCaio))).toEqual({ kind: "group" });
  });

  it("sends to the group when less than what is left of the part is open", () => {
    expect(billPaymentState(owing(1000, [payment("bill-1", 3000)]), bill(owesCaio))).toEqual({ kind: "group" });
  });

  it("sends to the group when I owe somebody else instead", () => {
    const state = billPaymentState(group(balance(ME, -5000), balance("bia", 5000)), bill(owesCaio));
    expect(state).toEqual({ kind: "group" });
  });

  it("is even when nothing is open anywhere", () => {
    expect(billPaymentState(group(), bill(owesCaio))).toEqual({ kind: "even" });
  });

  it("is even on a bill several people paid once my balance is zero", () => {
    const side = { direction: "owes" as const, parts: null, everyone: true };
    expect(billPaymentState(group(), bill(side))).toEqual({ kind: "even" });
  });

  it("sends to the group when several people paid the bill", () => {
    const side = { direction: "owes" as const, parts: null, everyone: true };
    expect(billPaymentState(owing(3000), bill(side))).toEqual({ kind: "group" });
  });

  it("offers everyone who owes me their own part, the largest first", () => {
    const state = billPaymentState(
      group(balance(ME, 15000), balance("bia", -10000), balance("caio", -5000)),
      bill({
        direction: "owed",
        parts: [
          { userId: "caio", cents: 4444 },
          { userId: "bia", cents: 7112 },
        ],
        everyone: true,
      }),
    );
    if (state.kind !== "open") expect.fail(`expected open, got ${state.kind}`);
    expect(
      state.debts.map(({ counterpartyId, amountCents, direction }) => [counterpartyId, amountCents, direction]),
    ).toEqual([
      ["bia", 7112, "owed"],
      ["caio", 4444, "owed"],
    ]);
  });
});
