import { beforeEach, describe, expect, it } from "vitest";
import { foldGroupLedger, type GroupLedgerState } from "./fold";
import {
  expenseDetailOf,
  expenseHealthOf,
  expenseSummariesOf,
  formerGuestsOf,
  guestsOf,
  lastBillPeopleOf,
  groupSpendingOf,
  paymentsOf,
  settlementsOf,
  type LedgerMeta,
  type LedgerVersionRow,
} from "./ledger-views";
import { sharedSpendingBetween } from "./group-spending";
import { balancesOf, guestOwedCents, userNetCents } from "./group-balances";
import type {
  ContentV1,
  ContentV2,
  ExpenseContent,
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  MoneyV1,
} from "./facts";
import type { ExpenseGroupSummary } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { moneyV1, expenseFact, settlementFact, voidFact, contentV1 } from "@/test/fact-fixtures";

const GROUP = "20000000-0000-0000-0000-000000000001";
const id = (prefix: string, n: number): string => `${prefix}-0000-0000-0000-${String(n).padStart(12, "0")}`;
const user = (n: number): string => id("00000000", n);
const guest = (n: number): string => id("10000000", n);
const expense = (n: number): string => id("30000000", n);
const settlementId = (n: number): string => id("40000000", n);
const [A, B, C] = [user(1), user(2), user(3)];
const [G1, G2, G3] = [guest(1), guest(2), guest(3)];
const VIEWER = A;

type Part = { u: string } | { g: string };

let seq = 0;
beforeEach(() => {
  seq = 0;
});

function member(userId: string, change: "invited" | "accepted" | "departed"): DecryptedFact {
  seq += 1;
  return { kind: "membership", seq, groupId: GROUP, userId, change, createdAt: "2026-11-02T10:00:00Z" };
}

function claim(guestId: string, userId: string): DecryptedFact {
  seq += 1;
  return { kind: "guest_claim", seq, groupId: GROUP, guestId, userId, createdAt: "2026-11-02T10:00:00Z" };
}

function money(
  parts: Part[],
  shares: number[],
  payers: [number, number][],
  type: MoneyV1["expenseType"] = "single_amount",
): MoneyV1 {
  return moneyV1({
    expenseType: type,
    totalCents: shares.reduce((sum, share) => sum + share, 0),
    participants: parts.map((part) =>
      "u" in part ? { kind: "user", userId: part.u } : { kind: "guest", guestId: part.g, displayName: "Convidado" },
    ),
    shares,
    payers: payers.map(([participantIndex, amountCents]) => ({ participantIndex, amountCents })),
  });
}

function version(
  expenseId: string,
  versionNo: number,
  authorId: string,
  value: MoneyV1,
  extra: Partial<DecryptedExpenseVersion> = {},
): DecryptedExpenseVersion {
  seq += 1;
  return expenseFact({
    seq,
    groupId: GROUP,
    expenseId,
    versionNo,
    authorId,
    money: value,
    createdAt: "2026-11-02T10:00:00Z",
    ...extra,
  });
}

function settle(input: {
  id: string;
  from: string;
  to: string;
  author: string;
  amountCents: number;
  at: string;
}): DecryptedSettlement {
  seq += 1;
  return settlementFact({
    seq,
    groupId: GROUP,
    settlementId: input.id,
    fromKind: "user",
    fromId: input.from,
    toUserId: input.to,
    authorId: input.author,
    amountCents: input.amountCents,
    createdAt: input.at,
  });
}

function voidOf(id: string, authorId: string, at: string): DecryptedFact {
  seq += 1;
  return voidFact({ seq, groupId: GROUP, settlementId: id, authorId, createdAt: at });
}

function content(overrides: Partial<ContentV1> = {}): ContentV1 {
  return contentV1("Mercado", { merchantName: "Extra", occurredOn: "2026-11-01", splitMethod: "equal", ...overrides });
}

function profile(n: number): Person {
  return { id: user(n), handle: `user${n}`, name: `Usuário ${n}`, avatarUrl: null, isBot: false };
}

function profiles(...ns: number[]): Map<string, Person> {
  return new Map(ns.map((n) => [user(n), profile(n)]));
}

function groupSummary(): ExpenseGroupSummary {
  return { id: GROUP, name: "Churrasco dos amigos", kind: "group" };
}

function meta(input: Partial<LedgerMeta> = {}): LedgerMeta {
  return {
    group: groupSummary(),
    profiles: new Map(),
    guestClaimLinkGenerations: new Map(),
    versions: new Map<string, Map<number, LedgerVersionRow>>(),
    ...input,
  };
}

function versionRow(
  expenseId: string,
  versionNo: number,
  authorId: string,
  createdAt: string,
  value: MoneyV1,
): [number, LedgerVersionRow] {
  return [versionNo, { expenseId, versionNo, authorId, createdAt, money: value }];
}

describe("settlementsOf", () => {
  it("lists valid settlements with fold timestamps and void stamps and drops invalid ones", () => {
    const value = money([{ u: A }, { u: B }], [200, 800], [[0, 1000]]);
    const expenseId = expense(1);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(C, "accepted"),
      version(expenseId, 1, A, value),
      settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 600, at: "2026-11-02T10:05:00Z" }),
      voidOf(settlementId(1), A, "2026-11-02T10:07:00Z"),
      settle({ id: settlementId(2), from: B, to: A, author: B, amountCents: 100, at: "2026-11-02T10:06:00Z" }),
      settle({ id: settlementId(3), from: B, to: A, author: C, amountCents: 100, at: "2026-11-02T10:08:00Z" }),
    ]);

    const settlements = settlementsOf(state);
    expect(settlements.map((row) => row.id)).toEqual([settlementId(2), settlementId(1)]);
    expect(settlements[0]).toEqual({
      id: settlementId(2),
      operationId: settlementId(2),
      groupId: GROUP,
      fromKind: "user",
      fromId: B,
      toUserId: A,
      amountCents: 100,
      status: "confirmed",
      createdBy: B,
      createdAt: "2026-11-02T10:06:00Z",
      confirmedAt: "2026-11-02T10:06:00Z",
      voidedAt: null,
      voidedBy: null,
    });
    expect(settlements[1]).toMatchObject({
      status: "voided",
      amountCents: 600,
      createdBy: B,
      confirmedAt: "2026-11-02T10:05:00Z",
      voidedAt: "2026-11-02T10:07:00Z",
      voidedBy: A,
    });
  });

  it("reads a guest's payment as the claimer's once the guest is claimed", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(C, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]])),
      {
        ...settle({ id: settlementId(1), from: G1, to: A, author: A, amountCents: 300, at: "2026-11-02T10:05:00Z" }),
        fromKind: "guest",
      },
      claim(G1, C),
    ]);

    expect(settlementsOf(state)).toEqual([
      {
        id: settlementId(1),
        operationId: settlementId(1),
        groupId: GROUP,
        fromKind: "user",
        fromId: C,
        toUserId: A,
        amountCents: 300,
        status: "confirmed",
        createdBy: A,
        createdAt: "2026-11-02T10:05:00Z",
        confirmedAt: "2026-11-02T10:05:00Z",
        voidedAt: null,
        voidedBy: null,
      },
    ]);
  });
});

describe("paymentsOf", () => {
  it("lists the valid payments that were not undone, with the bill of the linked ones", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(C, "accepted"),
      version(expense(1), 1, A, money([{ u: A }, { u: B }], [100, 900], [[0, 1000]])),
      {
        ...settle({ id: settlementId(1), from: B, to: A, author: B, amountCents: 600, at: "2026-11-02T10:05:00Z" }),
        billExpenseId: expense(1),
      },
      {
        ...settle({ id: settlementId(2), from: B, to: A, author: B, amountCents: 100, at: "2026-11-02T10:06:00Z" }),
        billExpenseId: expense(1),
      },
      voidOf(settlementId(2), A, "2026-11-02T10:07:00Z"),
      {
        ...settle({ id: settlementId(3), from: B, to: A, author: C, amountCents: 100, at: "2026-11-02T10:08:00Z" }),
        billExpenseId: expense(1),
      },
      settle({ id: settlementId(4), from: B, to: A, author: B, amountCents: 200, at: "2026-11-02T10:09:00Z" }),
    ]);

    expect(paymentsOf(state)).toEqual([
      {
        id: settlementId(1),
        expenseId: expense(1),
        fromId: B,
        toUserId: A,
        amountCents: 600,
        createdAt: "2026-11-02T10:05:00Z",
      },
      {
        id: settlementId(4),
        expenseId: null,
        fromId: B,
        toUserId: A,
        amountCents: 200,
        createdAt: "2026-11-02T10:09:00Z",
      },
    ]);
  });
});

describe("expenseSummariesOf", () => {
  const aPaysForAAndB = money([{ u: A }, { u: B }], [500, 500], [[0, 1000]]);
  const expense1 = expense(1);
  const expense2 = expense(2);
  const expense3 = expense(3);

  function stateWithExpenses(): GroupLedgerState {
    return foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense1, 1, A, aPaysForAAndB, { createdAt: "2026-11-02T10:01:00Z" }),
      version(expense2, 1, A, aPaysForAAndB, { createdAt: "2026-11-02T10:02:00Z" }),
      version(expense3, 1, A, aPaysForAAndB, { createdAt: "2026-11-02T10:03:00Z" }),
      version(expense3, 2, A, aPaysForAAndB, { lifecycle: "deleted", createdAt: "2026-11-02T10:04:00Z" }),
    ]);
  }

  it("joins content headers onto fold money and orders newest first by creation", () => {
    const contents = new Map([
      [expense1, new Map([[1, content()]])],
      [expense3, new Map([[2, content({ title: "Deletada" })]])],
    ]);
    const summaries = expenseSummariesOf({ state: stateWithExpenses(), contents, viewerId: VIEWER });

    expect(summaries.map((row) => row.id)).toEqual([expense3, expense2, expense1]);
    expect(summaries[2]).toMatchObject({
      groupId: GROUP,
      creatorId: A,
      status: "active",
      occurredOn: "2026-11-01",
      createdAt: "2026-11-02T10:01:00Z",
      versionNo: 1,
      title: "Mercado",
      merchantName: "Extra",
      expenseType: "single_amount",
      totalCents: 1000,
      myShareCents: 500,
      myPaidCents: 1000,
      participantCount: 2,
    });
  });

  it("keeps deleted expenses visible with zero viewer share", () => {
    const contents = new Map([[expense3, new Map([[2, content()]])]]);
    const summaries = expenseSummariesOf({ state: stateWithExpenses(), contents, viewerId: VIEWER });
    expect(summaries[0]).toMatchObject({
      status: "deleted",
      createdAt: "2026-11-02T10:03:00Z",
      versionNo: 2,
      title: "Mercado",
      myShareCents: 0,
      myPaidCents: 0,
      participantCount: 2,
    });
  });

  it("leaves header fields empty without content and reports the row as not display-ready", () => {
    const state = stateWithExpenses();
    const contents = new Map([[expense1, new Map([[1, content()]])]]);
    const summaries = expenseSummariesOf({ state, contents, viewerId: VIEWER });
    expect(summaries.find((row) => row.id === expense2)).toMatchObject({
      title: "",
      merchantName: null,
      occurredOn: "",
    });
    expect(expenseHealthOf({ state, contents, expenseId: expense2, chainValid: null })?.contentInconsistent).toBe(true);
    expect(expenseHealthOf({ state, contents, expenseId: expense1, chainValid: null })?.contentInconsistent).toBe(
      false,
    );
  });
});

describe("expenseDetailOf", () => {
  const expense1 = expense(1);
  const v1Money = money([{ u: A }, { u: B }, { g: G1 }], [800, 100, 100], [[0, 1000]], "itemized");
  const v2Money = money([{ u: A }, { g: G1 }], [800, 200], [[0, 1000]], "itemized");
  const v1Content = content({
    title: "Churrasco",
    merchantName: null,
    items: [
      { description: "Carne", quantityMilliunits: 1000, unitPriceCents: 800, totalPriceCents: 800, icon: "Beef" },
      { description: "Pão", quantityMilliunits: 2000, unitPriceCents: 100, totalPriceCents: 200, icon: null },
    ],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 0, amountCents: 800 },
      { itemIndex: 1, participantIndex: 1, amountCents: 100 },
      { itemIndex: 1, participantIndex: 2, amountCents: 100 },
    ],
  });
  const v2Content = content({
    title: "Churrasco com amigos",
    items: [
      { description: "Carne", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000, icon: null },
    ],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 0, amountCents: 800 },
      { itemIndex: 0, participantIndex: 1, amountCents: 200 },
    ],
    splitMethod: "fixed",
  });

  function detailState(): GroupLedgerState {
    return foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(C, "accepted"),
      version(expense1, 1, A, v1Money, { createdAt: "2026-11-02T10:01:00Z" }),
      version(expense1, 2, A, v2Money, { createdAt: "2026-11-02T10:02:00Z" }),
      version(expense1, 3, B, v2Money, { createdAt: "2026-11-02T10:03:00Z" }),
      claim(G1, C),
    ]);
  }

  function detailMeta(): LedgerMeta {
    return meta({
      profiles: profiles(1, 3),
      guestClaimLinkGenerations: new Map([[G1, 2]]),
      versions: new Map([[expense1, new Map([versionRow(expense1, 1, A, "2026-11-02T10:01:00Z", v1Money)])]]),
    });
  }

  const contents = new Map([
    [
      expense1,
      new Map([
        [1, v1Content],
        [2, v2Content],
      ]),
    ],
  ]);

  it("rebuilds payload, participants with claims, and per-valid-version change summaries", () => {
    const detail = expenseDetailOf({ state: detailState(), contents, expenseId: expense1, meta: detailMeta() });
    expect(detail).not.toBeNull();
    if (detail === null) return;

    expect(detail.expense).toEqual({
      id: expense1,
      groupId: GROUP,
      creatorId: A,
      status: "active",
      currentVersionNo: 2,
      lastRecordedVersionNo: 3,
      occurredOn: "2026-11-01",
      createdAt: "2026-11-02T10:01:00Z",
      deletedAt: null,
      deletedBy: null,
    });
    expect(detail.group).toEqual(groupSummary());
    expect(detail.current.versionNo).toBe(2);

    expect(detail.versions.map((row) => row.versionNo)).toEqual([2, 1]);
    expect(detail.versions[1]).toMatchObject({
      authorId: A,
      createdAt: "2026-11-02T10:01:00Z",
      title: "Churrasco",
      expenseType: "itemized",
      totalCents: 1000,
      changeSummary: null,
      payload: {
        items: [{ description: "Carne", icon: "Beef" }, { description: "Pão" }],
        participants: [
          { kind: "user", userId: A },
          { kind: "user", userId: B },
          { kind: "user", userId: C },
        ],
        shares: [800, 100, 100],
        payers: [{ participantIndex: 0, amountCents: 1000 }],
        itemAssignments: [
          { itemIndex: 0, participantIndex: 0, amountCents: 800 },
          { itemIndex: 1, participantIndex: 1, amountCents: 100 },
          { itemIndex: 1, participantIndex: 2, amountCents: 100 },
        ],
        splitMethod: "equal",
      },
    });

    expect(detail.versions[0]).toMatchObject({
      authorId: A,
      createdAt: "2026-11-02T10:02:00Z",
      title: "Churrasco com amigos",
      payload: {
        participants: [
          { kind: "user", userId: A },
          { kind: "user", userId: C },
        ],
        shares: [800, 200],
        itemAssignments: [
          { itemIndex: 0, participantIndex: 0, amountCents: 800 },
          { itemIndex: 0, participantIndex: 1, amountCents: 200 },
        ],
        splitMethod: "fixed",
      },
    });
    expect(detail.versions[0].changeSummary).toEqual({
      title: ["Churrasco", "Churrasco com amigos"],
      totalCents: null,
      participantsAdded: [],
      participantsRemoved: [B],
      payersChanged: false,
    });

    expect(detail.participants).toEqual([
      {
        participantIndex: 0,
        kind: "user",
        shareCents: 800,
        paidCents: 1000,
        user: profile(1),
        guest: null,
      },
      {
        participantIndex: 1,
        kind: "user",
        shareCents: 200,
        paidCents: 0,
        user: profile(3),
        guest: null,
      },
    ]);
  });

  it("shows a guest nobody claimed with the generation of their link", () => {
    const state = foldGroupLedger(GROUP, [member(A, "accepted"), version(expense1, 1, A, v2Money)]);
    const detail = expenseDetailOf({
      state,
      contents: new Map([[expense1, new Map([[1, v2Content]])]]),
      expenseId: expense1,
      meta: detailMeta(),
    });
    expect(detail?.participants[1]).toEqual({
      participantIndex: 1,
      kind: "guest",
      shareCents: 200,
      paidCents: 0,
      user: null,
      guest: { id: G1, displayName: "Convidado", claimLinkGeneration: 2 },
    });
  });

  it("shows somebody once on a deleted bill that lists their account and the guest they claimed later", () => {
    const [trip, dinner] = [expense(2), expense(1)];
    const both = money([{ u: A }, { u: C }, { g: G1 }], [400, 100, 500], [[0, 1000]], "itemized");
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(C, "accepted"),
      version(trip, 1, A, v2Money),
      version(dinner, 1, A, both),
      version(dinner, 2, A, both, { lifecycle: "deleted" }),
      claim(G1, C),
    ]);
    const shared = content({
      items: [
        { description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000, icon: null },
      ],
      itemAssignments: [400, 100, 500].map((amountCents, participantIndex) => ({
        itemIndex: 0,
        participantIndex,
        amountCents,
      })),
    });
    const contentsOfDinner = new Map([
      [
        dinner,
        new Map([
          [1, shared],
          [2, shared],
        ]),
      ],
    ]);
    const detail = expenseDetailOf({
      state,
      contents: contentsOfDinner,
      expenseId: dinner,
      meta: meta({
        profiles: profiles(1, 3),
        versions: new Map([[dinner, new Map([versionRow(dinner, 1, A, "2026-11-02T10:01:00Z", both)])]]),
      }),
    });

    expect(state.guestClaims.get(G1)).toBe(C);
    expect(detail?.participants.map(({ user, shareCents }) => [user?.id, shareCents])).toEqual([
      [A, 400],
      [C, 600],
    ]);
    expect(detail?.current.payload).toMatchObject({
      shares: [400, 600],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 400 },
        { itemIndex: 0, participantIndex: 1, amountCents: 600 },
      ],
    });
    const summaries = expenseSummariesOf({ state, contents: contentsOfDinner, viewerId: A });
    expect(summaries.find(({ id }) => id === dinner)?.participantCount).toBe(2);
  });

  it("does not count the account that took its guest's place as a new person", () => {
    const onTheBill = money([{ u: A }, { u: C }], [800, 200], [[0, 1000]], "itemized");
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      version(expense1, 1, A, v2Money),
      member(C, "accepted"),
      claim(G1, C),
      version(expense1, 2, A, onTheBill),
    ]);
    const versions = new Map([[expense1, new Map([versionRow(expense1, 1, A, "2026-11-02T10:01:00Z", v2Money)])]]);
    const sameContent = new Map([
      [
        expense1,
        new Map([
          [1, v2Content],
          [2, v2Content],
        ]),
      ],
    ]);

    const detail = expenseDetailOf({ state, contents: sameContent, expenseId: expense1, meta: meta({ versions }) });

    expect(detail?.current.changeSummary).toEqual({
      title: null,
      totalCents: null,
      participantsAdded: [],
      participantsRemoved: [],
      payersChanged: false,
    });
  });

  it("shows the last valid version and flags the invalid latest one", () => {
    const state = detailState();
    const detail = expenseDetailOf({ state, contents, expenseId: expense1, meta: detailMeta() });
    expect(detail?.current.versionNo).toBe(2);
    expect(detail?.expense).toMatchObject({ currentVersionNo: 2, lastRecordedVersionNo: 3 });
    expect(expenseHealthOf({ state, contents, expenseId: expense1, chainValid: false })).toEqual({
      invalidLatest: true,
      unsupported: false,
      contentInconsistent: false,
      chainValid: false,
      lastRecordedVersionNo: 3,
    });
  });

  it("reads the discount of a version that has one, and zero from one written before", () => {
    const discounted: ContentV2 = { ...v2Content, v: 2, discountCents: 100, fixedFeeCents: 100 };
    const withDiscount = new Map([
      [
        expense1,
        new Map<number, ExpenseContent>([
          [1, v1Content],
          [2, discounted],
        ]),
      ],
    ]);
    const detail = expenseDetailOf({
      state: detailState(),
      contents: withDiscount,
      expenseId: expense1,
      meta: detailMeta(),
    });
    expect(detail?.versions.map(({ versionNo, discountCents }) => [versionNo, discountCents])).toEqual([
      [2, 100],
      [1, 0],
    ]);
  });

  it("marks unsupported schema without hiding the last valid version", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense1, 1, A, v1Money),
      version(expense1, 2, A, v2Money, { schemaVersion: 2 }),
    ]);
    const detail = expenseDetailOf({ state, contents, expenseId: expense1, meta: detailMeta() });
    expect(detail?.current.versionNo).toBe(1);
    expect(expenseHealthOf({ state, contents, expenseId: expense1, chainValid: null })).toMatchObject({
      invalidLatest: false,
      unsupported: true,
      lastRecordedVersionNo: 2,
    });
  });

  it("flags content that does not rebuild the signed money", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense1, 1, A, v2Money),
    ]);
    const mismatched = new Map([[expense1, new Map([[1, v1Content]])]]);
    expect(
      expenseHealthOf({ state, contents: mismatched, expenseId: expense1, chainValid: null })?.contentInconsistent,
    ).toBe(true);
    expect(expenseHealthOf({ state, contents, expenseId: expense(9), chainValid: null })).toBeNull();
  });

  it("returns null without loaded content and reports the deleter from the fold head", () => {
    expect(
      expenseDetailOf({ state: detailState(), contents: new Map(), expenseId: expense1, meta: detailMeta() }),
    ).toBeNull();
    expect(expenseDetailOf({ state: detailState(), contents, expenseId: expense(9), meta: detailMeta() })).toBeNull();

    const deletedExpense = expense(4);
    const split = money([{ u: A }, { u: B }], [500, 500], [[0, 1000]]);
    const deletedState = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(deletedExpense, 1, A, split, { createdAt: "2026-11-02T10:01:00Z" }),
      version(deletedExpense, 2, B, split, { lifecycle: "deleted", createdAt: "2026-11-02T10:09:00Z" }),
    ]);
    const deletedMeta = meta({
      versions: new Map([[deletedExpense, new Map([versionRow(deletedExpense, 1, A, "2026-11-02T10:01:00Z", split)])]]),
    });
    const deletedContents = new Map([
      [
        deletedExpense,
        new Map([
          [1, content({ title: "Antes" })],
          [2, content()],
        ]),
      ],
    ]);
    const deleted = expenseDetailOf({
      state: deletedState,
      contents: deletedContents,
      expenseId: deletedExpense,
      meta: deletedMeta,
    });
    expect(deleted).toMatchObject({
      expense: {
        status: "deleted",
        currentVersionNo: 2,
        createdAt: "2026-11-02T10:01:00Z",
        deletedAt: "2026-11-02T10:09:00Z",
        deletedBy: B,
      },
    });
    expect(deleted?.versions.map((row) => row.versionNo)).toEqual([2, 1]);
  });
});

describe("groupSpendingOf", () => {
  it("joins member profiles and folds claimed guests into claimers", () => {
    const expense1 = expense(1);
    const expense2 = expense(2);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(C, "accepted"),
      version(expense1, 1, A, money([{ u: A }, { u: B }, { g: G1 }], [800, 100, 100], [[0, 1000]], "itemized")),
      version(expense2, 1, A, money([{ u: A }, { g: G2 }], [500, 500], [[0, 1000]])),
      claim(G1, C),
    ]);
    const spending = groupSpendingOf(state, profiles(1, 2, 3));

    expect(spending.totalCents).toBe(2000);
    expect(spending.expenseCount).toBe(2);
    expect(spending.participants).toEqual([
      { kind: "user", participantId: A, user: profile(1), shareCents: 1300, paidCents: 2000 },
      { kind: "user", participantId: B, user: profile(2), shareCents: 100, paidCents: 0 },
      { kind: "user", participantId: C, user: profile(3), shareCents: 100, paidCents: 0 },
      { kind: "guest", participantId: G2, displayName: "Convidado", shareCents: 500, paidCents: 0 },
    ]);
  });
});

describe("guestsOf", () => {
  it("lists unclaimed guests of active expenses from current money", () => {
    const active = expense(1);
    const removed = expense(2);
    const deleted = expense(3);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(C, "accepted"),
      version(active, 1, A, money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]])),
      claim(G1, C),
      version(removed, 1, A, money([{ u: A }, { g: G2 }], [500, 500], [[0, 1000]])),
      version(removed, 2, A, money([{ u: A }], [1000], [[0, 1000]])),
      version(deleted, 1, A, money([{ u: A }, { g: G3 }], [500, 500], [[0, 1000]])),
      version(deleted, 2, A, money([{ u: A }, { g: G3 }], [500, 500], [[0, 1000]]), { lifecycle: "deleted" }),
    ]);

    expect(guestsOf(state)).toEqual([]);
  });

  it("keeps guests that stay on the active current money", () => {
    const active = expense(1);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      version(active, 1, A, money([{ u: A }, { g: G2 }], [500, 500], [[0, 1000]])),
    ]);

    expect(guestsOf(state)).toEqual([{ id: G2, displayName: "Convidado", expenseId: active, billCount: 1 }]);
  });

  it("lists a guest once, by their latest name, with the bill that changed last and how many they are on", () => {
    const [breakfast, boat, dinner] = [expense(1), expense(2), expense(3)];
    const withG1 = (displayName: string): MoneyV1 => ({
      ...money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]]),
      participants: [
        { kind: "user", userId: A },
        { kind: "guest", guestId: G1, displayName },
      ],
    });
    const facts = [
      member(A, "accepted"),
      version(breakfast, 1, A, withG1("João")),
      version(boat, 1, A, withG1("João")),
      version(breakfast, 2, A, withG1("João Pedro")),
      version(dinner, 1, A, money([{ u: A }], [1000], [[0, 1000]])),
    ];

    expect(guestsOf(foldGroupLedger(GROUP, facts))).toEqual([
      { id: G1, displayName: "João Pedro", expenseId: breakfast, billCount: 2 },
    ]);
    const withoutBreakfast = version(breakfast, 3, A, withG1("João Pedro"), { lifecycle: "deleted" });
    expect(guestsOf(foldGroupLedger(GROUP, [...facts, withoutBreakfast]))).toEqual([
      { id: G1, displayName: "João Pedro", expenseId: boat, billCount: 1 },
    ]);
  });

  it("tells who was on the bill recorded last, whatever changed on older ones since", () => {
    const [breakfast, boat] = [expense(1), expense(2)];
    const forBoth = money([{ u: A }, { g: G1 }, { g: G2 }], [500, 500, 500], [[0, 1500]]);
    const forOne = money([{ u: A }, { g: G2 }], [500, 500], [[0, 1000]]);
    const facts = [
      member(A, "accepted"),
      version(breakfast, 1, A, forBoth),
      version(boat, 1, A, forOne),
      version(breakfast, 2, A, forBoth),
    ];
    const onLastBill = (ledger: DecryptedFact[]) => lastBillPeopleOf(foldGroupLedger(GROUP, ledger));

    expect(onLastBill(facts)).toEqual([A, G2]);
    expect(onLastBill([...facts, version(boat, 2, A, forOne, { lifecycle: "deleted" })])).toEqual([A, G1, G2]);
  });
});

describe("a devolução", () => {
  const dinner = expense(1);
  const refund = "30000000-0000-8000-0000-000000000002";
  const ledger = (): DecryptedFact[] => [
    member(A, "accepted"),
    member(B, "accepted"),
    member(C, "accepted"),
    version(dinner, 1, A, money([{ u: A }, { g: G1 }], [5000, 5000], [[0, 10000]])),
    version(refund, 1, A, money([{ u: A }, { g: G1 }], [0, 3000], [[0, 3000]])),
  ];

  it("is not counted in what the group spent", () => {
    const spending = groupSpendingOf(foldGroupLedger(GROUP, ledger()), profiles(1, 2, 3));

    expect(spending.totalCents).toBe(10000);
    expect(spending.expenseCount).toBe(1);
    expect(spending.participants).toEqual([
      { kind: "user", participantId: A, user: profile(1), shareCents: 5000, paidCents: 10000 },
      { kind: "user", participantId: B, user: profile(2), shareCents: 0, paidCents: 0 },
      { kind: "user", participantId: C, user: profile(3), shareCents: 0, paidCents: 0 },
      { kind: "guest", participantId: G1, displayName: "Convidado", shareCents: 5000, paidCents: 0 },
    ]);
  });

  it("is not spending between two people after the guest claims their place", () => {
    const state = foldGroupLedger(GROUP, [...ledger(), claim(G1, C)]);

    expect(sharedSpendingBetween(state, A, C)).toEqual({
      expenseCount: 1,
      totalCents: 10000,
      myShareCents: 5000,
      theirShareCents: 5000,
      lastBills: [{ id: dinner, createdAt: "2026-11-02T10:00:00Z" }],
    });
  });

  it("is passed over when the next bill picks its people", () => {
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(dinner, 1, A, money([{ u: A }, { u: B }], [500, 500], [[0, 1000]])),
      version(refund, 1, A, money([{ u: A }, { g: G1 }], [0, 3000], [[0, 3000]])),
    ]);

    expect(lastBillPeopleOf(state)).toEqual([A, B]);
  });

  it("still counts in the balances", () => {
    const balances = balancesOf(foldGroupLedger(GROUP, ledger()));

    expect(userNetCents(balances, A)).toBe(8000);
    expect(guestOwedCents(balances, G1)).toBe(8000);
  });
});

describe("formerGuestsOf", () => {
  it("lists claimed and tombstoned guests, not active ones, sorted by id", () => {
    const active = expense(1);
    const claimedGuest = expense(2);
    const deletedExpense = expense(3);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(C, "accepted"),
      version(active, 1, A, money([{ u: A }, { g: G2 }], [500, 500], [[0, 1000]])),
      version(deletedExpense, 1, A, money([{ u: A }, { g: G3 }], [500, 500], [[0, 1000]])),
      version(claimedGuest, 1, A, money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]])),
      claim(G1, C),
      version(deletedExpense, 2, A, money([{ u: A }, { g: G3 }], [500, 500], [[0, 1000]]), { lifecycle: "deleted" }),
    ]);

    expect(formerGuestsOf(state)).toEqual([
      { id: G1, displayName: "Convidado", claimedBy: C },
      { id: G3, displayName: "Convidado" },
    ]);
  });

  it("keeps the last valid label past an invalid version and the guest's later removal", () => {
    const expenseId = expense(1);
    const named = (displayName: string): MoneyV1 => ({
      ...money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]]),
      participants: [
        { kind: "user", userId: A },
        { kind: "guest", guestId: G1, displayName },
      ],
    });
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      version(expenseId, 1, A, money([{ u: A }, { g: G1 }], [500, 500], [[0, 1000]])),
      version(expenseId, 2, A, named("Ana")),
      version(expenseId, 3, A, named("Rafa"), { signatureValid: false }),
      version(expenseId, 4, A, money([{ u: A }], [1000], [[0, 1000]])),
    ]);

    expect(state.guestLabels.get(G1)).toBe("Ana");
    expect(formerGuestsOf(state)).toEqual([{ id: G1, displayName: "Ana" }]);
  });
});

describe("sharedSpendingBetween", () => {
  it("passes the fold result through", () => {
    const expense1 = expense(1);
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      version(expense1, 1, A, money([{ u: A }, { u: B }], [500, 500], [[0, 1000]])),
    ]);
    expect(sharedSpendingBetween(state, A, B)).toEqual({
      expenseCount: 1,
      totalCents: 1000,
      myShareCents: 500,
      theirShareCents: 500,
      lastBills: [{ id: expense1, createdAt: "2026-11-02T10:00:00Z" }],
    });
  });

  it("names the three newest bills both people are in, by when each was created", () => {
    const both = money([{ u: A }, { u: B }], [500, 500], [[0, 1000]]);
    const onDay = (day: number) => ({ createdAt: `2026-11-0${day}T10:00:00Z` });
    const state = foldGroupLedger(GROUP, [
      member(A, "accepted"),
      member(B, "accepted"),
      member(C, "accepted"),
      version(expense(1), 1, A, both, onDay(1)),
      version(expense(2), 1, A, both, onDay(2)),
      version(expense(3), 1, A, both, onDay(3)),
      version(expense(4), 1, A, both, onDay(4)),
      version(expense(5), 1, A, money([{ u: A }, { u: C }], [500, 500], [[0, 1000]]), onDay(5)),
      version(expense(1), 2, A, both, onDay(6)),
    ]);

    expect(sharedSpendingBetween(state, A, B).lastBills.map((bill) => bill.id)).toEqual([
      expense(4),
      expense(3),
      expense(2),
    ]);
  });
});
