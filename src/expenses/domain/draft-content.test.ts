import { describe, expect, it } from "vitest";
import { draftContents, hasMeaningfulDraft, type DraftInspectionState } from "./draft-content";
import type { DraftHeader, DraftItem, DraftPayer } from "@/expenses/domain/expense-draft";
import type { Person } from "@/people/domain/person";

describe("draftContents", () => {
  it("says only what the draft has", () => {
    expect(draftContents({ itemCount: 3, totalCents: 12000 })).toBe("3 itens, R$\u00a0120,00");
    expect(draftContents({ itemCount: 1, totalCents: 0 })).toBe("1 item");
    expect(draftContents({ itemCount: 0, totalCents: 8000 })).toBe("R$\u00a080,00");
    expect(draftContents({ itemCount: 0, totalCents: 0 })).toBeNull();
  });
});

const meId = "user-alice";
const meUser: Person = {
  id: meId,
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
};

const otherUser: Person = {
  id: "user-bob",
  handle: "bob",
  name: "Bob",
  avatarUrl: null,
  isBot: false,
};

function createBaselineItemized(): DraftInspectionState {
  const expense: DraftHeader = {
    id: "exp-itemized",
    groupId: "",
    creatorId: meId,
    title: "",
    expenseType: "itemized",
    serviceFeeBasisPoints: 1000,
    fixedFees: 0,
    discountCents: 0,
    createdAt: "2026-09-17T00:00:00Z",
  };

  return {
    expense,
    totalAmountInput: 0,
    participants: [meUser],
    guests: [],
    items: [],
    payers: [],
    splits: [],
    billSplits: [],
    occurredOn: null,
    receiptAccessKey: null,
    groupPick: null,
  };
}

function createBaselineSingleAmount(): DraftInspectionState {
  const expense: DraftHeader = {
    id: "exp-single",
    groupId: "",
    creatorId: meId,
    title: "",
    expenseType: "single_amount",
    serviceFeeBasisPoints: 0,
    fixedFees: 0,
    discountCents: 0,
    createdAt: "2026-09-17T00:00:00Z",
  };

  return {
    expense,
    totalAmountInput: 0,
    participants: [meUser],
    guests: [],
    items: [],
    payers: [],
    splits: [],
    billSplits: [],
    occurredOn: null,
    receiptAccessKey: null,
    groupPick: null,
  };
}

const sampleItem: DraftItem = {
  id: "item-1",
  expenseId: "exp-itemized",
  description: "Cerveja",
  quantity: 1,
  unitPriceCents: 1500,
  totalPriceCents: 1500,
  createdAt: "2026-09-17T00:00:00Z",
};

const samplePayer: DraftPayer = {
  expenseId: "exp-itemized",
  userId: meId,
  amountCents: 1500,
};

describe("hasMeaningfulDraft", () => {
  it("returns false when expense is null", () => {
    const state: DraftInspectionState = {
      ...createBaselineItemized(),
      expense: null,
    };
    expect(hasMeaningfulDraft(state, meId)).toBe(false);
  });

  it("returns false for fresh itemized baseline", () => {
    expect(hasMeaningfulDraft(createBaselineItemized(), meId)).toBe(false);
  });

  it("returns false for fresh single_amount baseline", () => {
    expect(hasMeaningfulDraft(createBaselineSingleAmount(), meId)).toBe(false);
  });

  it("returns true when +1 item is added to itemized baseline", () => {
    const state = createBaselineItemized();
    state.items = [sampleItem];
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns true when +1 participant is added", () => {
    const state = createBaselineItemized();
    state.participants = [meUser, otherUser];
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns false for a bill opened from a conversation and left as it came", () => {
    const itemized = createBaselineItemized();
    itemized.expense!.groupId = "dm-1";
    itemized.participants = [meUser, otherUser];
    expect(hasMeaningfulDraft(itemized, meId)).toBe(false);

    const single = createBaselineSingleAmount();
    single.expense!.groupId = "dm-1";
    single.expense!.title = "Cobrança - Bob";
    single.participants = [meUser, otherUser];
    expect(hasMeaningfulDraft(single, meId)).toBe(false);

    single.expense!.title = "Uber da volta";
    expect(hasMeaningfulDraft(single, meId)).toBe(true);
  });

  it("returns true when +1 payer is added", () => {
    const state = createBaselineItemized();
    state.payers = [samplePayer];
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns false when only occurredOn is set, a bare date is not authorship (#877)", () => {
    const state = createBaselineItemized();
    state.occurredOn = "2026-09-17";
    expect(hasMeaningfulDraft(state, meId)).toBe(false);
  });

  it("returns true for single_amount with only totalAmountInput 5000", () => {
    const state = createBaselineSingleAmount();
    state.totalAmountInput = 5000;
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns true when receiptAccessKey is set", () => {
    const state = createBaselineItemized();
    state.receiptAccessKey = "access-key-123";
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns true when a group pick is set, so the chosen group survives a leave", () => {
    const state = createBaselineItemized();
    state.groupPick = "create";
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns true when guests are added", () => {
    const state = createBaselineItemized();
    state.guests = [{ id: "guest-1", name: "Guest User", remoteId: null }];
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns false for a group's bill whose guests came along with it", () => {
    const state = createBaselineSingleAmount();
    state.expense!.groupId = "group-1";
    state.participants = [meUser, otherUser];
    state.guests = [{ id: "guest-1", name: "Guest User", remoteId: "guest-1" }];
    expect(hasMeaningfulDraft(state, meId)).toBe(false);
  });

  it("returns true when title deviates from baseline", () => {
    const state = createBaselineItemized();
    state.expense!.title = "Bar do Zé";
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });

  it("returns true when service fee deviates from baseline", () => {
    const state = createBaselineItemized();
    state.expense!.serviceFeeBasisPoints = 0;
    expect(hasMeaningfulDraft(state, meId)).toBe(true);
  });
});
