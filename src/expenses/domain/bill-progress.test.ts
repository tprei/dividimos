import { describe, expect, it } from "vitest";
import { emptyDraft, type DraftItem, type DraftItemSplit, type ExpenseDraft } from "@/expenses/domain/expense-draft";
import { makeExpense, userAlice, userBob } from "@/test/fixtures";
import {
  billBlocker,
  firstOpenQuestion,
  hasOnlyFirstAnswer,
  nextScreen,
  screenAt,
  type BillReadiness,
} from "./bill-progress";

const ME = userAlice.id;

function draft(overrides: Partial<ExpenseDraft> = {}): ExpenseDraft {
  return {
    ...emptyDraft(),
    expense: makeExpense({ expenseType: "single_amount", title: "Churrasco", groupId: "", serviceFeeBasisPoints: 0 }),
    totalAmountInput: 18600,
    participants: [userAlice],
    ...overrides,
  };
}

const PIZZA: DraftItem = {
  id: "i1",
  expenseId: "expense-1",
  description: "Pizza",
  quantity: 1000,
  unitPriceCents: 5000,
  totalPriceCents: 5000,
  createdAt: "2026-07-27",
};

function eats(userId: string, cents: number): DraftItemSplit {
  return { id: `s-${userId}`, itemId: PIZZA.id, userId, splitType: "equal", value: 50, computedAmountCents: cents };
}

function itemized(overrides: Partial<ExpenseDraft>): ExpenseDraft {
  return draft({
    expense: makeExpense({ title: "Pizzaria", groupId: "", serviceFeeBasisPoints: 0 }),
    totalAmountInput: 0,
    items: [PIZZA],
    participants: [userAlice, userBob],
    ...overrides,
  });
}

describe("where a bill goes on", () => {
  it("asks what is missing, in order", () => {
    expect(firstOpenQuestion(draft({ totalAmountInput: 0 }), ME)).toBe("what");
    expect(firstOpenQuestion(draft({ expense: makeExpense({ expenseType: "single_amount", title: "  " }) }), ME)).toBe(
      "what",
    );
    expect(firstOpenQuestion(draft(), ME)).toBe("who");
    expect(firstOpenQuestion(draft({ participants: [userAlice, userBob] }), ME)).toBe("check");
    expect(firstOpenQuestion(draft({ guests: [{ id: "g1", name: "Mari", remoteId: null }] }), ME)).toBe("check");
  });

  it("opens the division while an item has nobody", () => {
    expect(nextScreen(itemized({}), ME)).toEqual({ step: "check", openLine: "division" });
  });

  it("opens the division for somebody who came in after the items were handed out", () => {
    const handedOut = { splits: [eats(ME, 2500), eats(userBob.id, 2500)] };
    expect(screenAt("check", itemized(handedOut))).toEqual({ step: "check", openLine: null });
    expect(screenAt("check", itemized({ ...handedOut, guests: [{ id: "g1", name: "Mari", remoteId: null }] }))).toEqual(
      { step: "check", openLine: "division" },
    );
  });

  it("leaves the division closed for somebody who only paid", () => {
    const state = itemized({
      splits: [eats(ME, 5000)],
      payers: [{ expenseId: "expense-1", userId: userBob.id, amountCents: 5000 }],
    });
    expect(screenAt("check", state).openLine).toBeNull();
  });
});

describe("a draft that only has the first answer", () => {
  it("can give way without asking, until somebody or something else is in it", () => {
    expect(hasOnlyFirstAnswer(draft(), ME)).toBe(true);
    expect(hasOnlyFirstAnswer(draft({ participants: [userAlice, userBob] }), ME)).toBe(false);
    expect(hasOnlyFirstAnswer(draft({ items: [PIZZA] }), ME)).toBe(false);
    expect(hasOnlyFirstAnswer(draft({ expense: makeExpense({ groupId: "group-1" }) }), ME)).toBe(false);
  });
});

describe("what keeps a bill from being saved", () => {
  const ready: BillReadiness = {
    outsideReason: null,
    title: "Churrasco",
    amountValid: true,
    totalCents: 18600,
    items: null,
    peopleCount: 3,
    consumerCount: 3,
    payerCount: 1,
    paidInFull: true,
    involvedCount: 3,
  };

  it.each<[string | null, Partial<BillReadiness>]>([
    [null, {}],
    [
      "Tem uma versão mais recente desta conta.",
      { outsideReason: "Tem uma versão mais recente desta conta.", title: "" },
    ],
    ["Falta o nome da conta.", { title: " ", totalCents: 0 }],
    ["Falta o valor da conta.", { totalCents: 0 }],
    ["Falta alguém pra dividir com você.", { peopleCount: 1, consumerCount: 1, involvedCount: 1 }],
    ["Falta alguém pra dividir com você.", { consumerCount: 1, involvedCount: 1 }],
    ["Escolha quem consumiu.", { consumerCount: 0 }],
    ["Escolha quem pagou.", { payerCount: 0 }],
    [
      "Ainda não tem nenhum item.",
      {
        items: { count: 0, invalidCount: 0, serviceFeeValid: true, discountFits: true, unassignedCount: 0 },
        totalCents: 0,
      },
    ],
    [
      "Confira a taxa de serviço.",
      { items: { count: 3, invalidCount: 0, serviceFeeValid: false, discountFits: true, unassignedCount: 1 } },
    ],
    [
      "O desconto é maior que a soma dos itens.",
      {
        items: { count: 3, invalidCount: 0, serviceFeeValid: true, discountFits: false, unassignedCount: 1 },
        totalCents: 0,
      },
    ],
    [
      "Falta dizer de quem é 1 item.",
      { items: { count: 3, invalidCount: 0, serviceFeeValid: true, discountFits: true, unassignedCount: 1 } },
    ],
    [
      "Falta dizer de quem são 2 itens.",
      { items: { count: 3, invalidCount: 0, serviceFeeValid: true, discountFits: true, unassignedCount: 2 } },
    ],
  ])("says %s", (reason, change) => {
    expect(billBlocker({ ...ready, ...change })).toBe(reason);
  });
});
