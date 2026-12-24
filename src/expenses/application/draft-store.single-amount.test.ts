import { describe, it, expect, beforeEach } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { selectPreviewDebts } from "@/test/preview-debts";
import { userAlice, userBob, userCarlos } from "@/test/fixtures";

describe("Single amount expense flows", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
  });

  it("Flow 1: equal split R$300 between 3, one payer", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Almoço", "single_amount");
    store.updateExpense({ totalAmountInput: 30000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(2);

    const bobEntry = debts.find((e) => e.fromUserId === "user-bob");
    const carlosEntry = debts.find((e) => e.fromUserId === "user-carlos");
    expect(bobEntry!.amountCents).toBe(10000);
    expect(carlosEntry!.amountCents).toBe(10000);
  });

  it("Flow 2: percentage split 60/40", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Bar", "single_amount");
    store.updateExpense({ totalAmountInput: 10000 });
    store.addParticipant(userBob);

    store.splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 6000 },
      { userId: "user-bob", basisPoints: 4000 },
    ]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    expect(debts[0].fromUserId).toBe("user-bob");
    expect(debts[0].toUserId).toBe("user-alice");
    expect(debts[0].amountCents).toBe(4000);
  });

  it("Flow 3: fixed split with unequal amounts", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Cinema", "single_amount");
    store.updateExpense({ totalAmountInput: 8000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillByFixed([
      { userId: "user-alice", amountCents: 2000 },
      { userId: "user-bob", amountCents: 3000 },
      { userId: "user-carlos", amountCents: 3000 },
    ]);
    store.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(2);
    const totalOwed = debts.reduce((s, e) => s + e.amountCents, 0);
    expect(totalOwed).toBe(6000);
  });

  it("Flow 4: two payers, equal consumption", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Uber", "single_amount");
    store.updateExpense({ totalAmountInput: 6000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    store.setPayerAmount("user-alice", 4000);
    store.setPayerAmount("user-bob", 2000);

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    expect(debts[0].fromUserId).toBe("user-carlos");
    expect(debts[0].toUserId).toBe("user-alice");
    expect(debts[0].amountCents).toBe(2000);
  });

  it("Flow 5: everyone paid their share → no debts, settled", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "single_amount");
    store.updateExpense({ totalAmountInput: 6000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);

    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    store.splitPaymentEqually(["user-alice", "user-bob", "user-carlos"]);

    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(0);
  });
});
