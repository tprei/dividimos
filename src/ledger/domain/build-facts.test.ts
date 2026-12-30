import { describe, expect, it } from "vitest";

import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

import { buildFactPayloads, checkContentAgainstMoney } from "./build-facts";
import type { ContentV1, ContentV2, MoneyV1 } from "@/ledger/domain/facts";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ALICE = uid(1);

function header(overrides: Partial<ExpenseHeader> = {}): ExpenseHeader {
  return {
    occurredOn: "2026-11-01",
    title: "Churrasco",
    merchantName: null,
    expenseType: "itemized",
    totalCents: 100,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    ...overrides,
  };
}

function itemizedPayload(): ExpensePayload {
  return {
    items: [
      { description: "Carvão", quantityMilliunits: 1000, unitPriceCents: 35, totalPriceCents: 35 },
      { description: "Pão", quantityMilliunits: 1000, unitPriceCents: 65, totalPriceCents: 65 },
    ],
    participants: [
      { kind: "user", userId: ALICE },
      { kind: "guest", guestId: null, displayName: "  Ana  " },
    ],
    shares: [50, 50],
    payers: [{ participantIndex: 0, amountCents: 100 }],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 0, amountCents: 35 },
      { itemIndex: 1, participantIndex: 1, amountCents: 65 },
    ],
    splitMethod: "fixed",
  };
}

function mintFirstGuest(): { mintGuestId: () => string; minted: () => string } {
  let minted = "";
  return {
    mintGuestId: () => {
      if (minted === "") minted = gid(7);
      return minted;
    },
    minted: () => minted,
  };
}

describe("buildFactPayloads", () => {
  it("builds canonical money and content from the payload", () => {
    const { mintGuestId, minted } = mintFirstGuest();
    const result = buildFactPayloads({
      header: header(),
      payload: itemizedPayload(),
      mintGuestId,
      assignmentRoomId: null,
    });
    if (!result.ok) throw new Error(`build failed at ${JSON.stringify(result.issue)}`);
    expect(result.value.money).toEqual({
      v: 1,
      expenseType: "itemized",
      totalCents: 100,
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: gid(7), displayName: "Ana" },
      ],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      assignmentRoomId: null,
    });
    expect(minted()).toBe(gid(7));
    expect(result.value.content.v).toBe(1);
    expect(result.value.content.title).toBe("Churrasco");
    expect(result.value.content.splitMethod).toBe("fixed");
  });

  it("keeps an existing guest id without minting", () => {
    const payload = itemizedPayload();
    payload.participants = [
      { kind: "user", userId: ALICE },
      { kind: "guest", guestId: gid(3), displayName: "Ana" },
    ];
    let mints = 0;
    const result = buildFactPayloads({
      header: header(),
      payload,
      mintGuestId: () => {
        mints += 1;
        return gid(9);
      },
      assignmentRoomId: null,
    });
    expect(result.ok).toBe(true);
    expect(mints).toBe(0);
    if (result.ok) {
      expect(result.value.money.participants[1]).toEqual({ kind: "guest", guestId: gid(3), displayName: "Ana" });
    }
  });

  it("builds single-amount expenses with null assignments", () => {
    const payload: ExpensePayload = {
      items: [],
      participants: [{ kind: "user", userId: ALICE }],
      shares: [100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      itemAssignments: null,
      splitMethod: "equal",
    };
    const result = buildFactPayloads({
      header: header({ expenseType: "single_amount" }),
      payload,
      mintGuestId: () => gid(1),
      assignmentRoomId: null,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.money.expenseType).toBe("single_amount");
      expect(result.value.content.items).toEqual([]);
      expect(result.value.content.itemAssignments).toBeNull();
    }
  });

  it("keeps the discount in the second content version, and nothing about it in the money", () => {
    const result = buildFactPayloads({
      header: header({ totalCents: 75, discountCents: 25 }),
      payload: { ...itemizedPayload(), shares: [26, 49], payers: [{ participantIndex: 0, amountCents: 75 }] },
      mintGuestId: () => gid(7),
      assignmentRoomId: null,
    });
    if (!result.ok) throw new Error(`build failed at ${JSON.stringify(result.issue)}`);
    const { content, money } = result.value;
    expect(content).toMatchObject({ v: 2, discountCents: 25 });
    expect(money).toMatchObject({ v: 1, totalCents: 75, shares: [26, 49] });
    expect(money).not.toHaveProperty("discountCents");
    expect(checkContentAgainstMoney(content, money)).toBe(true);
  });

  it("refuses a discount on a bill with a single total", () => {
    const result = buildFactPayloads({
      header: header({ expenseType: "single_amount", discountCents: 1 }),
      payload: { ...itemizedPayload(), items: [], itemAssignments: null, splitMethod: "equal" },
      mintGuestId: () => gid(7),
      assignmentRoomId: null,
    });
    expect(result.ok).toBe(false);
  });

  it("keeps a zero-cent assignment row from an even split of a cheap item", () => {
    const payload: ExpensePayload = {
      items: [{ description: "Palito", quantityMilliunits: 1000, unitPriceCents: 1, totalPriceCents: 1 }],
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: gid(3), displayName: "Ana" },
      ],
      shares: [1, 0],
      payers: [{ participantIndex: 0, amountCents: 1 }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 1 },
        { itemIndex: 0, participantIndex: 1, amountCents: 0 },
      ],
      splitMethod: null,
    };
    const result = buildFactPayloads({
      header: header({ totalCents: 1 }),
      payload,
      mintGuestId: () => gid(3),
      assignmentRoomId: null,
    });
    expect(result.ok).toBe(true);
  });
});

describe("checkContentAgainstMoney", () => {
  const participants = [
    { kind: "user" as const, userId: ALICE },
    { kind: "guest" as const, guestId: gid(3), displayName: "Ana" },
  ];

  it("confirms content whose lines, fees, and assignments rebuild the shares", () => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "itemized",
      totalCents: 10_500,
      participants,
      shares: [6_300, 4_200],
      payers: [{ participantIndex: 0, amountCents: 10_500 }],
      assignmentRoomId: null,
    };
    const content: ContentV1 = {
      v: 1,
      title: "t",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 500,
      fixedFeeCents: 0,
      items: [{ description: "x", quantityMilliunits: 2000, unitPriceCents: 5000, totalPriceCents: 10000, icon: null }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 6000 },
        { itemIndex: 0, participantIndex: 1, amountCents: 4000 },
      ],
      splitMethod: "percentage",
    };
    expect(checkContentAgainstMoney(content, money)).toBe(true);
  });

  it("flags a total that does not reconcile and shares that diverge", () => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "itemized",
      totalCents: 999,
      participants,
      shares: [55, 50],
      payers: [{ participantIndex: 0, amountCents: 999 }],
      assignmentRoomId: null,
    };
    const content: ContentV1 = {
      v: 1,
      title: "t",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      items: [{ description: "x", quantityMilliunits: 1000, unitPriceCents: 100, totalPriceCents: 100, icon: null }],
      itemAssignments: null,
      splitMethod: null,
    };
    expect(checkContentAgainstMoney(content, money)).toBe(false);

    const divergent: ContentV1 = {
      ...content,
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 80 },
        { itemIndex: 0, participantIndex: 1, amountCents: 20 },
      ],
    };
    expect(checkContentAgainstMoney(divergent, { ...money, totalCents: 100 })).toBe(false);
  });

  function discountedBill(input: {
    dishes: readonly { cents: number; participantIndex: number }[];
    serviceFeeBasisPoints?: number;
    fixedFeeCents?: number;
    discountCents: number;
  }): ContentV2 {
    return {
      v: 2,
      title: "Almoço",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: input.serviceFeeBasisPoints ?? 0,
      fixedFeeCents: input.fixedFeeCents ?? 0,
      discountCents: input.discountCents,
      items: input.dishes.map(({ cents }, index) => ({
        description: `Prato ${index}`,
        quantityMilliunits: 1000,
        unitPriceCents: cents,
        totalPriceCents: cents,
        icon: null,
      })),
      itemAssignments: input.dishes.map(({ cents, participantIndex }, itemIndex) => ({
        itemIndex,
        participantIndex,
        amountCents: cents,
      })),
      splitMethod: null,
    };
  }

  function moneyOf(shares: number[]): MoneyV1 {
    const totalCents = shares.reduce((sum, cents) => sum + cents, 0);
    return {
      v: 1,
      expenseType: "itemized",
      totalCents,
      participants: shares.map((_, index) => ({ kind: "user", userId: uid(index + 1) })),
      shares,
      payers: [{ participantIndex: 0, amountCents: totalCents }],
      assignmentRoomId: null,
    };
  }

  const delivery = discountedBill({
    dishes: [4500, 4500, 3999, 4999].map((cents, participantIndex) => ({ cents, participantIndex })),
    fixedFeeCents: 199,
    discountCents: 2500,
  });

  it("takes each person's part of the discount off their share", () => {
    expect(checkContentAgainstMoney(delivery, moneyOf([3925, 3925, 3493, 4354]))).toBe(true);
    expect(checkContentAgainstMoney(delivery, moneyOf([3925, 3925, 3494, 4353]))).toBe(false);
  });

  it("flags a bill whose shares were charged without the discount", () => {
    expect(checkContentAgainstMoney(delivery, moneyOf([4550, 4550, 4049, 5048]))).toBe(false);
  });

  it("charges the service fee on the items before the discount", () => {
    const rodizio = discountedBill({
      dishes: [
        { cents: 17_980, participantIndex: 0 },
        { cents: 1600, participantIndex: 0 },
      ],
      serviceFeeBasisPoints: 1200,
      discountCents: 8990,
    });
    expect(checkContentAgainstMoney(rodizio, moneyOf([12_940]))).toBe(true);
  });

  it("accepts a discount that covers every item and refuses one cent more", () => {
    const covered = (discountCents: number) =>
      discountedBill({ dishes: [{ cents: 4500, participantIndex: 0 }], fixedFeeCents: 199, discountCents });
    expect(checkContentAgainstMoney(covered(4500), moneyOf([199]))).toBe(true);
    expect(checkContentAgainstMoney(covered(4501), moneyOf([198]))).toBe(false);
  });

  it.each([
    { split: "a room charged the fee to everyone", shares: [67, 3316, 3316], matches: true },
    { split: "a bill divided by hand charged it to who has an item", shares: [0, 3350, 3349], matches: true },
    { split: "somebody without an item got part of the discount", shares: [0, 3351, 3348], matches: false },
  ])("with a person without items, $split: $matches", ({ shares, matches }) => {
    const twoDishes = discountedBill({
      dishes: [
        { cents: 4500, participantIndex: 1 },
        { cents: 4500, participantIndex: 2 },
      ],
      fixedFeeCents: 199,
      discountCents: 2500,
    });
    expect(checkContentAgainstMoney(twoDishes, moneyOf(shares))).toBe(matches);
  });

  it.each([
    { split: "among everyone, as a room does", shares: [333, 3480, 1618], matches: true },
    { split: "among who has an item, as a bill divided by hand does", shares: [0, 3647, 1784], matches: true },
    { split: "all on the person without an item", shares: [999, 3147, 1285], matches: false },
    { split: "with one cent out of place", shares: [1, 3646, 1784], matches: false },
  ])("a fixed fee $split: $matches", ({ shares, matches }) => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "itemized",
      totalCents: 5431,
      participants: [...participants, { kind: "guest", guestId: gid(4), displayName: "Quim" }],
      shares,
      payers: [{ participantIndex: 0, amountCents: 5431 }],
      assignmentRoomId: null,
    };
    const content: ContentV1 = {
      v: 1,
      title: "Mercado",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 999,
      items: [
        { description: "Arroz", quantityMilliunits: 1000, unitPriceCents: 3147, totalPriceCents: 3147, icon: null },
        { description: "Sabão", quantityMilliunits: 1000, unitPriceCents: 1285, totalPriceCents: 1285, icon: null },
      ],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 1, amountCents: 3147 },
        { itemIndex: 1, participantIndex: 2, amountCents: 1285 },
      ],
      splitMethod: null,
    };
    expect(checkContentAgainstMoney(content, money)).toBe(matches);
  });

  it("follows a one-cent fixed fee to whoever has the item or to the first person", () => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "itemized",
      totalCents: 101,
      participants,
      shares: [0, 101],
      payers: [{ participantIndex: 0, amountCents: 101 }],
      assignmentRoomId: null,
    };
    const content: ContentV1 = {
      v: 1,
      title: "t",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 1,
      items: [{ description: "x", quantityMilliunits: 1000, unitPriceCents: 100, totalPriceCents: 100, icon: null }],
      itemAssignments: [{ itemIndex: 0, participantIndex: 1, amountCents: 100 }],
      splitMethod: null,
    };
    expect(checkContentAgainstMoney(content, money)).toBe(true);
    expect(checkContentAgainstMoney(content, { ...money, shares: [1, 100] })).toBe(true);
    expect(checkContentAgainstMoney(content, { ...money, shares: [2, 99] })).toBe(false);
  });

  it("requires single_amount content to be empty, fee-free, and unassigned", () => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "single_amount",
      totalCents: 100,
      participants,
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      assignmentRoomId: null,
    };
    const empty: ContentV1 = {
      v: 1,
      title: "t",
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      items: [],
      itemAssignments: null,
      splitMethod: "equal",
    };
    expect(checkContentAgainstMoney(empty, money)).toBe(true);
    expect(checkContentAgainstMoney({ ...empty, fixedFeeCents: 10 }, money)).toBe(false);
    expect(
      checkContentAgainstMoney(
        {
          ...empty,
          items: [
            { description: "x", quantityMilliunits: 1000, unitPriceCents: 100, totalPriceCents: 100, icon: null },
          ],
        },
        money,
      ),
    ).toBe(false);
  });
});
