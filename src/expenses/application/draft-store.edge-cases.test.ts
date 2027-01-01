import { describe, it, expect, beforeEach } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { selectPreviewDebts } from "@/test/preview-debts";
import { userAlice, userBob, userCarlos } from "@/test/fixtures";
import type { Person } from "@/people/domain/person";
import { person } from "@/test/store-fixtures";

function makeUser(id: string, name: string): Person {
  return person({ id, handle: id, name });
}

describe("Edge cases", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
  });

  it("payer consumed nothing → full debt transfer to consumer", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Gift", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.addParticipant(userBob);

    store.splitBillByFixed([{ userId: "user-bob", amountCents: 5000 }]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    expect(debts[0].fromUserId).toBe("user-bob");
    expect(debts[0].toUserId).toBe("user-alice");
    expect(debts[0].amountCents).toBe(5000);
  });

  it("everyone consumed and paid equally → no debts", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Split", "single_amount");
    store.updateExpense({ totalAmountInput: 9000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    store.splitPaymentEqually(["user-alice", "user-bob", "user-carlos"]);

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(0);
  });

  it("R$0.01 between 3 people → handles sub-cent gracefully", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Tiny", "single_amount");
    store.updateExpense({ totalAmountInput: 1 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    const splits = useDraftStore.getState().billSplits;

    const total = splits.reduce((s, bs) => s + bs.computedAmountCents, 0);
    expect(total).toBe(1);

    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts.length).toBeLessThanOrEqual(1);
  });

  it("switching expense type clears data properly", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "itemized");
    store.addParticipant(userBob);

    store.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 5000, totalPriceCents: 5000 });
    const itemId = useDraftStore.getState().items[0].id;
    store.assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    store.setPayerFull("user-alice");

    store.createExpense("Test", "single_amount");
    store.addParticipant(userBob);
    expect(useDraftStore.getState().items).toHaveLength(0);
    expect(useDraftStore.getState().splits).toHaveLength(0);
    expect(useDraftStore.getState().expense!.serviceFeeBasisPoints).toBe(0);

    store.updateExpense({ totalAmountInput: 10000 });
    store.splitBillEqually(["user-alice", "user-bob"]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    expect(debts[0].amountCents).toBe(5000);
  });

  it("switching from single_amount to itemized clears billSplits", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "single_amount");
    store.updateExpense({ totalAmountInput: 10000 });
    store.addParticipant(userBob);
    store.splitBillEqually(["user-alice", "user-bob"]);
    expect(useDraftStore.getState().billSplits).toHaveLength(2);

    store.createExpense("Test", "itemized");
    expect(useDraftStore.getState().billSplits).toHaveLength(0);
    expect(useDraftStore.getState().expense!.serviceFeeBasisPoints).toBe(1000);
  });

  it("large expense: R$10,000 split 5 ways", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Expensive", "single_amount");
    store.updateExpense({ totalAmountInput: 1000000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);
    const dave = makeUser("dave", "Dave");
    const eve = makeUser("eve", "Eve");
    store.addParticipant(dave);
    store.addParticipant(eve);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos", "dave", "eve"]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(4);
    const total = debts.reduce((s, e) => s + e.amountCents, 0);
    expect(total).toBe(800000);
  });

  it("no payers set → produces no preview debts", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "single_amount");
    store.updateExpense({ totalAmountInput: 6000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);

    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([]);
  });

  it("rounding: 3-way split totals match", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "single_amount");
    store.updateExpense({ totalAmountInput: 10000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);

    const splits = useDraftStore.getState().billSplits;
    const total = splits.reduce((s, bs) => s + bs.computedAmountCents, 0);
    expect(total).toBe(10000);
  });

  it("itemized rounding: service fee on odd split", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "itemized");
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.addItem({ description: "Shared", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    store.assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);

    const splits = useDraftStore.getState().splits;
    const splitTotal = splits.reduce((s, sp) => s + sp.computedAmountCents, 0);
    expect(splitTotal).toBe(10000);

    const aliceTotal = store.getParticipantTotal("user-alice");
    const bobTotal = store.getParticipantTotal("user-bob");
    const carlosTotal = store.getParticipantTotal("user-carlos");
    expect(Math.abs(aliceTotal + bobTotal + carlosTotal - 11000)).toBeLessThanOrEqual(3);
  });

  it("reset clears everything", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "itemized");
    store.addParticipant(userBob);
    store.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 5000, totalPriceCents: 5000 });

    store.reset();

    const state = useDraftStore.getState();
    expect(state.expense).toBeNull();
    expect(state.participants).toHaveLength(0);
    expect(state.items).toHaveLength(0);
    expect(state.splits).toHaveLength(0);
    expect(state.billSplits).toHaveLength(0);
    expect(selectPreviewDebts(state)).toHaveLength(0);
  });
});
