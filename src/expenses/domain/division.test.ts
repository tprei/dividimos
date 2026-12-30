import { describe, expect, it } from "vitest";
import { sharesByPerson } from "@/expenses/domain/division";
import type { DraftItem, DraftItemSplit } from "@/expenses/domain/expense-draft";
import { makeExpense } from "@/test/fixtures";

function item(id: string, totalPriceCents: number): DraftItem {
  return {
    id,
    expenseId: "expense-1",
    description: id,
    quantity: 1000,
    unitPriceCents: totalPriceCents,
    totalPriceCents,
    createdAt: "2026-12-20T20:00:00Z",
  };
}

function part(itemId: string, userId: string, cents: number): DraftItemSplit {
  return { id: `${itemId}-${userId}`, itemId, userId, splitType: "fixed", value: cents, computedAmountCents: cents };
}

describe("sharesByPerson on a bill by items", () => {
  it("charges nobody a fee before the first item has an owner", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 1300, fixedFees: 1800 }),
      ["celeste", "taina"],
      [item("moqueca", 4069)],
      [],
      [],
    );

    expect([...shares]).toEqual([
      ["celeste", 0],
      ["taina", 0],
    ]);
  });

  it("leaves out the service fee of the part of an item nobody has yet", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 1300 }),
      ["celeste", "taina"],
      [item("moqueca", 4000), item("cocada", 6000)],
      [part("moqueca", "taina", 1000)],
      [],
    );

    expect([...shares]).toEqual([
      ["celeste", 0],
      ["taina", 1130],
    ]);
  });

  it("still leaves out an item nobody has when typed parts pass another item whose price went down", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 1000 }),
      ["celeste", "taina"],
      [item("moqueca", 3000), item("cocada", 1000)],
      [part("moqueca", "celeste", 2000), part("moqueca", "taina", 2000)],
      [],
    );

    expect([...shares]).toEqual([
      ["celeste", 2160],
      ["taina", 2160],
    ]);
  });

  it("charges no fixed fee to who only shares a one-cent item and gets none of it", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 0, fixedFees: 1000 }),
      ["noemi", "davi"],
      [item("combo", 9000), item("brinde", 1)],
      [part("combo", "noemi", 9000), part("brinde", "noemi", 1), part("brinde", "davi", 0)],
      [],
    );

    expect([...shares]).toEqual([
      ["noemi", 10001],
      ["davi", 0],
    ]);
  });

  const DISHES = [item("strogonoff", 4500), item("feijoada", 4500), item("parmegiana", 3999), item("file", 4999)];
  const FRIENDS = ["noemi", "davi", "celeste", "taina"];

  it("takes the discount off by what each person had and splits the fixed fee evenly", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 0, fixedFees: 199, discountCents: 2500 }),
      FRIENDS,
      DISHES,
      DISHES.map(({ id, totalPriceCents }, index) => part(id, FRIENDS[index], totalPriceCents)),
      [],
    );

    expect([...shares]).toEqual([
      ["noemi", 3925],
      ["davi", 3925],
      ["celeste", 3493],
      ["taina", 4354],
    ]);
  });

  it("holds the discount of a dish nobody has and gives none to who has nothing", () => {
    const shares = sharesByPerson(
      makeExpense({ serviceFeeBasisPoints: 0, discountCents: 2500 }),
      FRIENDS,
      DISHES,
      [part("strogonoff", "noemi", 4500)],
      [],
    );

    expect([...shares]).toEqual([
      ["noemi", 3875],
      ["davi", 0],
      ["celeste", 0],
      ["taina", 0],
    ]);
  });
});
