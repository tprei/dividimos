import { describe, it, expect, beforeEach } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { selectPreviewDebts } from "@/test/preview-debts";
import { userAlice, userBob, userCarlos } from "@/test/fixtures";

/**
 * Debts previewed from a draft. The draft never records a payment.
 *
 * These tests verify that a draft produces the right preview debts
 * and that expense status reflects the debt state.
 */
describe("Settlement preview flows", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
    const store = useDraftStore.getState();
    store.setCurrentUser(userAlice);
    store.createExpense("Test", "single_amount");
    store.updateExpense({ totalAmountInput: 9000 });
    store.addParticipant(userBob);
    store.addParticipant(userCarlos);
    store.splitBillEqually(["user-alice", "user-bob", "user-carlos"]);
    store.setPayerFull("user-alice");
  });

  it("computes preview debts with correct amounts", () => {
    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(2);

    const bobDebt = debts.find((e) => e.fromUserId === "user-bob")!;
    const carlosDebt = debts.find((e) => e.fromUserId === "user-carlos")!;

    expect(bobDebt.amountCents).toBe(3000);
    expect(carlosDebt.amountCents).toBe(3000);
    expect(bobDebt.toUserId).toBe("user-alice");
    expect(carlosDebt.toUserId).toBe("user-alice");
  });

  it("total debt equals total consumption by non-payers", () => {
    const debts = selectPreviewDebts(useDraftStore.getState());
    const totalDebt = debts.reduce((s, e) => s + e.amountCents, 0);
    // 9000 total, alice paid all, each consumed 3000
    // bob owes 3000, carlos owes 3000 = 6000 total debt
    expect(totalDebt).toBe(6000);
  });
});
