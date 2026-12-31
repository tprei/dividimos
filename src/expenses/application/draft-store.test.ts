import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  makeExpenseVersion as makeVersion,
  makeGuestParticipant,
  makeGroupMember as makeMember,
  makeUserParticipant,
  userAlice,
  userBob,
  userCarlos,
} from "@/test/fixtures";
import { useDraftStore } from "./draft-store";
import { selectPreviewDebts } from "@/test/preview-debts";
import { type PendingCreate } from "../domain/expense-draft";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { divisionForItem } from "@/expenses/domain/item-division";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { buildExpensePayload } from "@/expenses/domain/draft-to-expense";
import { guestLook } from "@/people/domain/guest-look";
import { useAppStore } from "@/store/app-store";
import { snapshot } from "@/test/store-fixtures";

const DRAFT_STORAGE_KEY = `dividimos-draft:${getSupabaseStorageNamespace()}`;
function setup() {
  const s = useDraftStore.getState();
  s.setCurrentUser(userAlice);
  return s;
}

beforeEach(() => {
  useDraftStore.getState().reset();
  useDraftStore.setState({ currentUser: null });
});

afterEach(() => {
  useDraftStore.getState().reset();
  useDraftStore.setState({ currentUser: null });
});

describe("createExpense", () => {
  it("creates an itemized expense with 10% service fee", () => {
    setup().createExpense("Jantar", "itemized");
    const { expense } = useDraftStore.getState();
    expect(expense?.expenseType).toBe("itemized");
    expect(expense?.serviceFeeBasisPoints).toBe(1000);
  });

  it("creates a single_amount expense with 0% service fee", () => {
    setup().createExpense("Aluguel", "single_amount");
    const { expense } = useDraftStore.getState();
    expect(expense?.expenseType).toBe("single_amount");
    expect(expense?.serviceFeeBasisPoints).toBe(0);
  });

  it("sets currentUser as first participant", () => {
    setup().createExpense("Test", "itemized");
    const { participants } = useDraftStore.getState();
    expect(participants).toHaveLength(1);
    expect(participants[0].id).toBe("user-alice");
  });

  it("sets groupId when provided", () => {
    setup().createExpense("Test", "itemized", undefined, "group-123");
    const { expense } = useDraftStore.getState();
    expect(expense?.groupId).toBe("group-123");
  });

  it("defaults groupId to empty string when not provided", () => {
    setup().createExpense("Test", "itemized");
    const { expense } = useDraftStore.getState();
    expect(expense?.groupId).toBe("");
  });
});

describe("addParticipant / addGuest (zero share, no payer, eligibility)", () => {
  it("adding a participant creates no payer and derives a zero share until assigned", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    // Alice consumes the whole item; Bob is added afterward with no assignment.
    useDraftStore
      .getState()
      .setItemDivision(itemId, { mode: "fixed", shares: [{ participantId: "user-alice", cents: 10000 }] });
    s.addParticipant(userBob);

    const state = useDraftStore.getState();
    expect(state.participants.map((p) => p.id)).toContain("user-bob");
    expect(state.payers).toEqual([]);
    expect(state.getParticipantTotal("user-bob")).toBe(0);
    expect(state.getParticipantTotal("user-alice")).toBe(11000);
  });

  it("a zero-share added participant is an eligible payer candidate", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 5000 });
    s.addParticipant(userBob);
    expect(useDraftStore.getState().getParticipantTotal("user-bob")).toBe(0);
    const result = useDraftStore.getState().setPayerFull("user-bob");
    expect(result).toBeNull();
    expect(useDraftStore.getState().payers).toMatchObject([{ userId: "user-bob", amountCents: 5000 }]);
  });

  it("adding a guest creates no payer and is never an eligible payer candidate", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 5000 });
    const guestId = s.addGuest("Maria");

    const state = useDraftStore.getState();
    expect(state.guests.map((g) => g.id)).toContain(guestId);
    expect(state.payers).toEqual([]);
    expect(state.getParticipantTotal(guestId)).toBe(0);

    const result = useDraftStore.getState().setPayerFull(guestId);
    expect(result).toEqual({ code: "ineligible_payer", payerIndex: 0 });
    expect(useDraftStore.getState().payers).toEqual([]);
  });
});

describe("assignItemsEqually", () => {
  function setupItemizedExpense() {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    return useDraftStore.getState();
  }

  it("splits 10000 cents equally among 3 people", () => {
    const s = setupItemizedExpense();
    const itemId = useDraftStore.getState().items[0].id;
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    s.assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);
    const splits = useDraftStore.getState().splits;
    const amounts = splits.map((s) => s.computedAmountCents).sort((a, b) => b - a);
    expect(amounts).toEqual([3334, 3333, 3333]);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(10000);
  });

  it("splits 100 cents equally among 2 people", () => {
    const s = setupItemizedExpense();
    useDraftStore
      .getState()
      .updateItem(useDraftStore.getState().items[0].id, { totalPriceCents: 100, unitPriceCents: 100 });
    const itemId = useDraftStore.getState().items[0].id;
    s.addParticipant(userBob);
    s.assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    const amounts = useDraftStore.getState().splits.map((s) => s.computedAmountCents);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(amounts.every((a) => a === 50)).toBe(true);
  });

  it("splits 100 cents among 3 people with remainder distribution", () => {
    const s = setupItemizedExpense();
    useDraftStore
      .getState()
      .updateItem(useDraftStore.getState().items[0].id, { totalPriceCents: 100, unitPriceCents: 100 });
    const itemId = useDraftStore.getState().items[0].id;
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    s.assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);
    const amounts = useDraftStore
      .getState()
      .splits.map((s) => s.computedAmountCents)
      .sort((a, b) => b - a);
    expect(amounts).toEqual([34, 33, 33]);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("keeps people who share every item level, whatever order the items were assigned in", () => {
    const s = setup();
    s.createExpense("Bar", "itemized");
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    for (const cents of [1_000, 1_000, 700, 1_000, 2_500, 1_000]) {
      s.addItem({ description: "Rodada", quantity: 1000, unitPriceCents: cents, totalPriceCents: cents });
    }
    const people = ["user-alice", "user-bob", "user-carlos"];
    const itemIds = useDraftStore.getState().items.map((item) => item.id);
    s.assignItemsEqually(itemIds.slice(3), people);
    s.assignItemsEqually(itemIds.slice(0, 3), people);
    const { splits } = useDraftStore.getState();
    const spent = people.map((id) =>
      splits.filter(({ userId }) => userId === id).reduce((sum, split) => sum + split.computedAmountCents, 0),
    );
    expect(spent).toEqual([2_400, 2_400, 2_400]);
  });

  it("is a no-op when userIds is empty", () => {
    const s = setupItemizedExpense();
    const itemId = useDraftStore.getState().items[0].id;
    s.assignItemsEqually([itemId], []);
    expect(useDraftStore.getState().splits).toHaveLength(0);
  });
});

describe("setItemDivision", () => {
  function setupItemizedExpense() {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addParticipant(userBob);
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    return useDraftStore.getState();
  }

  it("stores equal shares that reconcile to the item", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "equal",
      shares: [
        { participantId: "user-alice", cents: 5000 },
        { participantId: "user-bob", cents: 5000 },
      ],
    });
    const state = useDraftStore.getState();
    expect(state.splits).toHaveLength(2);
    expect(divisionForItem(state.items[0], state.splits)).toEqual({
      mode: "equal",
      shares: [
        { participantId: "user-alice", cents: 5000 },
        { participantId: "user-bob", cents: 5000 },
      ],
    });
  });

  it("ignores a division that references someone who is no longer in the bill", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "equal",
      shares: [
        { participantId: "user-alice", cents: 5000 },
        { participantId: "user-carol", cents: 5000 },
      ],
    });
    const state = useDraftStore.getState();
    expect(state.splits).toHaveLength(0);
    expect(divisionForItem(state.items[0], state.splits)).toBeNull();
  });

  it("stores exact percentage shares", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "percentage",
      shares: [
        { participantId: "user-alice", cents: 7500, basisPoints: 7500 },
        { participantId: "user-bob", cents: 2500, basisPoints: 2500 },
      ],
    });
    const state = useDraftStore.getState();
    expect(state.splits.map((split) => [split.splitType, split.value, split.computedAmountCents])).toEqual([
      ["percentage", 75, 7500],
      ["percentage", 25, 2500],
    ]);
  });

  it("stores fixed shares that reconcile to the item", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "fixed",
      shares: [
        { participantId: "user-alice", cents: 6500 },
        { participantId: "user-bob", cents: 3500 },
      ],
    });
    const state = useDraftStore.getState();
    expect(divisionForItem(state.items[0], state.splits)).toEqual({
      mode: "fixed",
      shares: [
        { participantId: "user-alice", cents: 6500 },
        { participantId: "user-bob", cents: 3500 },
      ],
    });
  });

  it("recomputes equal shares when the item amount changes", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "equal",
      shares: [
        { participantId: "user-alice", cents: 5000 },
        { participantId: "user-bob", cents: 5000 },
      ],
    });
    s.updateItem(itemId, { totalPriceCents: 10001, unitPriceCents: 10001 });
    expect(useDraftStore.getState().splits.map((split) => split.computedAmountCents)).toEqual([5001, 5000]);
  });

  it("preserves fixed shares and exposes their mismatch after an amount change", () => {
    const s = setupItemizedExpense();
    const itemId = s.items[0].id;
    s.setItemDivision(itemId, {
      mode: "fixed",
      shares: [
        { participantId: "user-alice", cents: 6500 },
        { participantId: "user-bob", cents: 3500 },
      ],
    });
    s.updateItem(itemId, { totalPriceCents: 12000, unitPriceCents: 12000 });
    const state = useDraftStore.getState();
    expect(state.splits.map((split) => split.computedAmountCents)).toEqual([6500, 3500]);
    expect(divisionForItem(state.items[0], state.splits)).toBeNull();
  });
});

describe("splitBillEqually", () => {
  function setupSingleAmountExpense(totalAmountInput: number) {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput });
    s.addParticipant(userBob);
    return useDraftStore.getState();
  }

  it("splits total equally and sum matches totalAmountInput", () => {
    const s = setupSingleAmountExpense(10000);
    s.splitBillEqually(["user-alice", "user-bob"]);
    const splits = useDraftStore.getState().billSplits;
    expect(splits).toHaveLength(2);
    expect(splits.reduce((sum, s) => sum + s.computedAmountCents, 0)).toBe(10000);
  });

  it("applies remainder to first person when not evenly divisible", () => {
    const s = setupSingleAmountExpense(10001);
    s.splitBillEqually(["user-alice", "user-bob"]);
    const amounts = useDraftStore
      .getState()
      .billSplits.map((s) => s.computedAmountCents)
      .sort((a, b) => b - a);
    expect(amounts[0]).toBe(5001);
    expect(amounts[1]).toBe(5000);
  });
});

describe("split writes are idempotent", () => {
  it("keeps a saved custom split untouched when the same values are re-applied", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 10000 });
    s.addParticipant(userBob);
    useDraftStore.getState().splitBillByFixed([
      { userId: "user-alice", amountCents: 7000 },
      { userId: "user-bob", amountCents: 3000 },
    ]);

    const saved = useDraftStore.getState().billSplits;
    let notifications = 0;
    const unsubscribe = useDraftStore.subscribe(() => {
      notifications += 1;
    });

    // What the division UI does on mount: recompute and hand back the same
    // allocation it just read.
    useDraftStore.getState().splitBillByFixed([
      { userId: "user-alice", amountCents: 7000 },
      { userId: "user-bob", amountCents: 3000 },
    ]);
    unsubscribe();

    expect(notifications).toBe(0);
    expect(useDraftStore.getState().billSplits).toBe(saved);
  });

  it("still writes when an amount actually changes", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 10000 });
    s.addParticipant(userBob);
    useDraftStore.getState().splitBillByFixed([
      { userId: "user-alice", amountCents: 7000 },
      { userId: "user-bob", amountCents: 3000 },
    ]);

    useDraftStore.getState().splitBillByFixed([
      { userId: "user-alice", amountCents: 6000 },
      { userId: "user-bob", amountCents: 4000 },
    ]);

    expect(useDraftStore.getState().billSplits.map((split) => split.computedAmountCents)).toEqual([6000, 4000]);
  });
});

describe("splitBillByBasisPoints", () => {
  function setupSingleAmountExpense(totalAmountInput = 10000) {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput });
    return useDraftStore.getState();
  }

  it("allocates an exact basis point split", () => {
    const s = setupSingleAmountExpense();
    s.addParticipant(userBob);
    s.splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 5000 },
      { userId: "user-bob", basisPoints: 5000 },
    ]);
    const splits = useDraftStore.getState().billSplits;
    expect(splits.map((split) => split.computedAmountCents)).toEqual([5000, 5000]);
    expect(splits.map((split) => split.value)).toEqual([50, 50]);
  });

  it("uses largest-remainder allocation in assignment order", () => {
    const s = setupSingleAmountExpense(100);
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    s.splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 3333 },
      { userId: "user-bob", basisPoints: 3333 },
      { userId: "user-carlos", basisPoints: 3334 },
    ]);
    expect(useDraftStore.getState().billSplits.map((split) => split.computedAmountCents)).toEqual([33, 33, 34]);
  });

  it("rejects assignments below the exact basis point total", () => {
    const s = setupSingleAmountExpense();
    s.addParticipant(userBob);
    s.splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 5000 },
      { userId: "user-bob", basisPoints: 4999 },
    ]);
    expect(useDraftStore.getState().billSplits).toHaveLength(0);
  });

  it("rejects assignments above the exact basis point total", () => {
    const s = setupSingleAmountExpense();
    s.addParticipant(userBob);
    s.splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 5000 },
      { userId: "user-bob", basisPoints: 5001 },
    ]);
    expect(useDraftStore.getState().billSplits).toHaveLength(0);
  });

  it("is a no-op when no bill exists", () => {
    useDraftStore.getState().splitBillByBasisPoints([
      { userId: "user-alice", basisPoints: 5000 },
      { userId: "user-bob", basisPoints: 5000 },
    ]);
    expect(useDraftStore.getState().billSplits).toHaveLength(0);
  });
});

describe("splitPaymentEqually", () => {
  it("splits grand total equally and sum matches", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 9999 });
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    s.splitPaymentEqually(["user-alice", "user-bob", "user-carlos"]);
    const { payers } = useDraftStore.getState();
    expect(payers).toHaveLength(3);
    expect(payers.reduce((sum, p) => sum + p.amountCents, 0)).toBe(9999);
  });
});

describe("getGrandTotal", () => {
  it("returns 0 when no expense", () => {
    expect(useDraftStore.getState().getGrandTotal()).toBe(0);
  });

  it("returns totalAmountInput for single_amount expense", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 5000 });
    expect(useDraftStore.getState().getGrandTotal()).toBe(5000);
  });

  it("returns items + service fee + fixed fees for itemized expense", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore
      .getState()
      .addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    useDraftStore.getState().updateExpense({ fixedFees: 500 });
    // 10000 items + 10% service fee (1000) + 500 fixed = 11500
    expect(useDraftStore.getState().getGrandTotal()).toBe(11500);
  });

  it("returns 0 for empty itemized expense with no items", () => {
    setup().createExpense("Test", "itemized");
    expect(useDraftStore.getState().getGrandTotal()).toBe(0);
  });

  it("computes the exact half-up fee from basis points, not a float-drifted percent", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addItem({ description: "X", quantity: 1000, unitPriceCents: 250, totalPriceCents: 250 });
    // 250 cents at 6460 bps: floor((250*6460+5000)/10000) = 162 (half-up).
    // Math.round(250 * (6460/100) / 100) would drift to 161 because
    // 6460/100 is not exactly representable as a float.
    useDraftStore.getState().updateExpense({ serviceFeeBasisPoints: 6460 });
    expect(useDraftStore.getState().getGrandTotal()).toBe(250 + 162);
  });
});

describe("getParticipantTotal", () => {
  it("returns 0 when no expense", () => {
    expect(useDraftStore.getState().getParticipantTotal("user-alice")).toBe(0);
  });

  it("returns matching billSplit amount for single_amount expense", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().splitBillEqually(["user-alice", "user-bob"]);
    expect(useDraftStore.getState().getParticipantTotal("user-alice")).toBe(5000);
  });

  it("sum of all participant totals equals getGrandTotal (invariant)", () => {
    setup().createExpense("Test", "itemized");
    const { addParticipant, addItem, assignItemsEqually, getGrandTotal, getParticipantTotal } =
      useDraftStore.getState();
    addParticipant(userBob);
    addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    const grandTotal = getGrandTotal();
    const participantSum = ["user-alice", "user-bob"].reduce((sum, id) => sum + getParticipantTotal(id), 0);
    expect(participantSum).toBe(grandTotal);
  });

  it("participant totals sum exactly to grandTotal with 3-way split and service fee", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    const { addParticipant, addItem, assignItemsEqually, getGrandTotal, getParticipantTotal } =
      useDraftStore.getState();
    addParticipant(userBob);
    addParticipant(userCarlos);
    addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);
    const grandTotal = getGrandTotal();
    const participantSum = ["user-alice", "user-bob", "user-carlos"].reduce(
      (sum, id) => sum + getParticipantTotal(id),
      0,
    );
    expect(participantSum).toBe(grandTotal);
  });

  it("participant totals sum exactly with fixed fees", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    useDraftStore.getState().updateExpense({ fixedFees: 100 });
    const { addParticipant, addItem, assignItemsEqually, getGrandTotal, getParticipantTotal } =
      useDraftStore.getState();
    addParticipant(userBob);
    addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    const grandTotal = getGrandTotal();
    const participantSum = ["user-alice", "user-bob"].reduce((sum, id) => sum + getParticipantTotal(id), 0);
    expect(participantSum).toBe(grandTotal);
  });
});

describe("selectPreviewDebts", () => {
  it("produces one debt edge for two participants with one payer", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    const { addItem, assignItemsEqually, setPayerFull } = useDraftStore.getState();
    addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    setPayerFull("user-alice");
    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    // 5000 item split + 10% service fee (500) = 5500 owed by Bob
    expect(debts[0]).toMatchObject({ fromUserId: "user-bob", toUserId: "user-alice", amountCents: 5500 });
  });

  it("produces no debts when payer consumed everything", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    const { addItem, setItemDivision, setPayerFull } = useDraftStore.getState();
    addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    setItemDivision(itemId, { mode: "fixed", shares: [{ participantId: "user-alice", cents: 10000 }] });
    setPayerFull("user-alice");
    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(0);
  });

  it("does not synthesize the creator as a payer when no payer was selected", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    useDraftStore.getState().splitBillEqually(["user-alice", "user-bob"]);

    expect(useDraftStore.getState().payers).toEqual([]);
    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([]);
  });

  it("returned edges carry fromUserId, toUserId and amountCents", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    useDraftStore.getState().splitBillEqually(["user-alice", "user-bob"]);
    useDraftStore.getState().setPayerFull("user-alice");
    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    const debt = debts[0];
    expect(debt).toHaveProperty("fromUserId");
    expect(debt).toHaveProperty("toUserId");
    expect(debt).toHaveProperty("amountCents");
  });
});

describe("participant consumption", () => {
  it("splits a single_amount total into per-participant consumption", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 10000 });
    s.addParticipant(userBob);
    s.splitBillEqually(["user-alice", "user-bob"]);

    const state = useDraftStore.getState();
    expect(state.getParticipantTotal("user-alice")).toBe(5000);
    expect(state.getParticipantTotal("user-bob")).toBe(5000);
  });

  it("includes the service fee in itemized participant consumption", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addParticipant(userBob);
    s.addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    s.assignItemsEqually([itemId], ["user-alice", "user-bob"]);

    const state = useDraftStore.getState();
    expect(state.getParticipantTotal("user-alice")).toBe(5500);
    expect(state.getParticipantTotal("user-bob")).toBe(5500);
  });

  it("retains zero-share participant identity and allows that user to pay", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addParticipant(userBob);
    s.addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    s.setItemDivision(itemId, { mode: "fixed", shares: [{ participantId: "user-alice", cents: 10000 }] });

    const state = useDraftStore.getState();
    expect(state.getParticipantTotal("user-alice")).toBe(11000);
    expect(state.getParticipantTotal("user-bob")).toBe(0);

    expect(s.setPayerFull("user-bob")).toBeNull();
    expect(useDraftStore.getState().payers).toEqual([
      expect.objectContaining({ userId: "user-bob", amountCents: 11000 }),
    ]);
  });
});

describe("payers as top-level state", () => {
  it("setPayerFull stores payer at top level with expenseId", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 5000 });
    s.setPayerFull("user-alice");
    const { payers, expense } = useDraftStore.getState();
    expect(payers).toHaveLength(1);
    expect(payers[0].expenseId).toBe(expense?.id);
    expect(payers[0].userId).toBe("user-alice");
    expect(payers[0].amountCents).toBe(5000);
  });

  it("setPayerAmount adds or updates payer", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.addParticipant(userBob);
    s.setPayerAmount("user-alice", 3000);
    s.setPayerAmount("user-bob", 2000);
    expect(useDraftStore.getState().payers).toHaveLength(2);
    s.setPayerAmount("user-alice", 4000);
    const { payers } = useDraftStore.getState();
    expect(payers).toHaveLength(2);
    expect(payers.find((p) => p.userId === "user-alice")?.amountCents).toBe(4000);
  });

  it("removePayerEntry removes payer", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.addParticipant(userBob);
    s.setPayerAmount("user-alice", 3000);
    s.setPayerAmount("user-bob", 2000);
    s.removePayerEntry("user-alice");
    expect(useDraftStore.getState().payers).toHaveLength(1);
    expect(useDraftStore.getState().payers[0].userId).toBe("user-bob");
  });

  it("reset clears payers", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.setPayerFull("user-alice");
    s.reset();
    expect(useDraftStore.getState().payers).toHaveLength(0);
  });

  it("clears payers only when the authoritative total changes", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 5000 });
    s.addParticipant(userBob);
    s.setPayerAmount("user-alice", 5000);
    const payer = useDraftStore.getState().payers[0];

    s.splitBillByFixed([
      { userId: "user-alice", amountCents: 2500 },
      { userId: "user-bob", amountCents: 2500 },
    ]);
    expect(useDraftStore.getState().payers).toEqual([payer]);
    expect(useDraftStore.getState().payers[0]).toBe(payer);

    s.updateExpense({ title: "Mesmo total" });
    expect(useDraftStore.getState().payers[0]).toBe(payer);

    s.updateExpense({ totalAmountInput: 6000 });
    expect(useDraftStore.getState().payers).toEqual([]);
  });

  it("clears payers when an itemized total changes", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addItem({ description: "X", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    s.setPayerFull("user-alice");

    s.updateItem(useDraftStore.getState().items[0].id, {
      unitPriceCents: 12000,
      totalPriceCents: 12000,
    });

    expect(useDraftStore.getState().payers).toEqual([]);
  });

  it("rejects ineligible user and guest payer candidates without mutation", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 5000 });
    const guestId = s.addGuest("Diana");
    s.setPayerFull("user-alice");
    const payers = useDraftStore.getState().payers;

    expect(s.setPayerFull("user-bob")).toEqual({
      code: "ineligible_payer",
      payerIndex: 0,
    });
    expect(s.setPayerAmount(guestId, 1000)).toEqual({
      code: "ineligible_payer",
      payerIndex: 0,
    });
    expect(s.splitPaymentEqually(["user-alice", guestId])).toEqual({
      code: "ineligible_payer",
      payerIndex: 1,
    });
    expect(useDraftStore.getState().payers).toBe(payers);
  });
});

describe("reset", () => {
  it("clears all state fields including guests", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addParticipant(userBob);
    s.addGuest("Diana");
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 5000, totalPriceCents: 5000 });
    s.setPayerFull("user-alice");

    s.reset();

    const state = useDraftStore.getState();
    expect(state.expense).toBeNull();
    expect(state.totalAmountInput).toBe(0);
    expect(state.participants).toHaveLength(0);
    expect(state.guests).toHaveLength(0);
    expect(state.items).toHaveLength(0);
    expect(state.payers).toHaveLength(0);
    expect(state.splits).toHaveLength(0);
    expect(state.billSplits).toHaveLength(0);
    expect(selectPreviewDebts(state)).toHaveLength(0);
  });
});

describe("hydrateFromVoice", () => {
  it("creates a single_amount expense from voice result", () => {
    setup();
    useDraftStore.getState().hydrateFromVoice(
      {
        title: "Uber",
        amountCents: 2500,
        expenseType: "single_amount",
        items: [],
        participants: [],
        merchantName: null,
      },
      "group-1",
    );

    const { expense, totalAmountInput, items, participants } = useDraftStore.getState();
    expect(expense?.title).toBe("Uber");
    expect(expense?.expenseType).toBe("single_amount");
    expect(expense?.groupId).toBe("group-1");
    expect(expense?.serviceFeeBasisPoints).toBe(0);
    expect(totalAmountInput).toBe(2500);
    expect(items).toHaveLength(0);
    expect(participants).toHaveLength(1);
    expect(participants[0].id).toBe("user-alice");
  });

  it("creates an itemized expense with items from voice result", () => {
    setup();
    useDraftStore.getState().hydrateFromVoice(
      {
        title: "Bar do Zé",
        amountCents: 5500,
        expenseType: "itemized",
        items: [
          { description: "Cerveja", quantity: 2000, unitPriceCents: 1500, totalCents: 3000 },
          { description: "Pizza", quantity: 1000, unitPriceCents: 2500, totalCents: 2500 },
        ],
        participants: [],
        merchantName: "Bar do Zé",
      },
      "group-1",
    );

    const { expense, items, totalAmountInput } = useDraftStore.getState();
    expect(expense?.expenseType).toBe("itemized");
    expect(expense?.merchantName).toBe("Bar do Zé");
    expect(expense?.serviceFeeBasisPoints).toBe(0);
    expect(useDraftStore.getState().getGrandTotal()).toBe(5500);
    expect(items).toHaveLength(2);
    expect(items[0].description).toBe("Cerveja");
    expect(items[0].totalPriceCents).toBe(3000);
    expect(items[1].description).toBe("Pizza");
    expect(items[1].totalPriceCents).toBe(2500);
    expect(totalAmountInput).toBe(0);
  });

  it("resets previous state before hydrating", () => {
    setup();
    useDraftStore.getState().createExpense("Old", "itemized");
    useDraftStore.getState().addItem({
      description: "Old item",
      quantity: 1000,
      unitPriceCents: 1000,
      totalPriceCents: 1000,
    });

    useDraftStore.getState().hydrateFromVoice({
      title: "New",
      amountCents: 500,
      expenseType: "single_amount",
      items: [],
      participants: [],
      merchantName: null,
    });

    const { expense, items } = useDraftStore.getState();
    expect(expense?.title).toBe("New");
    expect(items).toHaveLength(0);
  });

  it("does nothing when currentUser is not set", () => {
    useDraftStore.getState().reset();
    useDraftStore.setState({ currentUser: null });

    useDraftStore.getState().hydrateFromVoice({
      title: "Test",
      amountCents: 1000,
      expenseType: "single_amount",
      items: [],
      participants: [],
      merchantName: null,
    });

    expect(useDraftStore.getState().expense).toBeNull();
  });

  it("uses fallback title when voice result title is empty", () => {
    setup();
    useDraftStore.getState().hydrateFromVoice({
      title: "",
      amountCents: 1000,
      expenseType: "single_amount",
      items: [],
      participants: [],
      merchantName: null,
    });

    expect(useDraftStore.getState().expense?.title).toBe("Conta por voz");
  });

  it("defaults groupId to empty string when not provided", () => {
    setup();
    useDraftStore.getState().hydrateFromVoice({
      title: "Test",
      amountCents: 1000,
      expenseType: "single_amount",
      items: [],
      participants: [],
      merchantName: null,
    });

    expect(useDraftStore.getState().expense?.groupId).toBe("");
  });
});

describe("guest management", () => {
  it("addGuest creates a guest with guest_ prefix ID", () => {
    setup().createExpense("Test", "itemized");
    const guestId = useDraftStore.getState().addGuest("Diana");
    expect(guestId).toMatch(/^guest_/);
    const { guests } = useDraftStore.getState();
    expect(guests).toHaveLength(1);
    expect(guests[0]).toEqual({ id: guestId, name: "Diana", remoteId: null, mintedId: expect.any(String) });
    expect(guestLook(guestId)).toEqual(guestLook(guests[0].mintedId ?? ""));
  });

  it("gives each new guest an animal that nobody on the bill or in its group has", () => {
    const known = Array.from({ length: 12 }, (_, n) => ({
      id: `known-${n}`,
      displayName: `Guest ${n}`,
      expenseId: "e",
      billCount: 1,
    }));
    useAppStore.setState({ groups: { g1: snapshot("g1", { guests: known }) } });
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().setGroupSelection("g1");
    const animalOf = (id: string) => guestLook(id).animal;
    const taken = new Set(known.map(({ id }) => animalOf(id)));
    const names = ["Ana", "Bia", "Caio", "Dito", "Eva"];
    const added = names.map((name) => animalOf(useDraftStore.getState().addGuest(name)));
    useAppStore.getState().reset();

    expect(new Set(added).size).toBe(names.length);
    expect(added.filter((animal) => taken.has(animal))).toEqual([]);
  });

  it("addGuest allows multiple guests", () => {
    setup().createExpense("Test", "itemized");
    const s = useDraftStore.getState();
    s.addGuest("Diana");
    s.addGuest("Eduardo");
    s.addGuest("Fernanda");
    expect(useDraftStore.getState().guests).toHaveLength(3);
  });

  it("removeGuest removes the guest", () => {
    setup().createExpense("Test", "itemized");
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().addGuest("Eduardo");
    useDraftStore.getState().removeGuest(guestId);
    const { guests } = useDraftStore.getState();
    expect(guests).toHaveLength(1);
    expect(guests[0].name).toBe("Eduardo");
  });

  it("removeGuest cascades to splits", () => {
    setup().createExpense("Test", "itemized");
    const s = useDraftStore.getState();
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", guestId]);
    expect(useDraftStore.getState().splits).toHaveLength(2);
    useDraftStore.getState().removeGuest(guestId);
    expect(useDraftStore.getState().splits).toHaveLength(1);
    expect(useDraftStore.getState().splits[0].userId).toBe("user-alice");
  });

  it("removeGuest cascades to billSplits", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    expect(useDraftStore.getState().billSplits).toHaveLength(2);
    useDraftStore.getState().removeGuest(guestId);
    expect(useDraftStore.getState().billSplits).toHaveLength(1);
    expect(useDraftStore.getState().billSplits[0].userId).toBe("user-alice");
  });

  it("createExpense clears guests", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addGuest("Diana");
    expect(useDraftStore.getState().guests).toHaveLength(1);
    useDraftStore.getState().createExpense("New", "itemized");
    expect(useDraftStore.getState().guests).toHaveLength(0);
  });
});

describe("guests in splits and ledger", () => {
  it("assignItemsEqually works with mix of participants and guests", () => {
    setup().createExpense("Test", "itemized");
    const s = useDraftStore.getState();
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", guestId]);
    const splits = useDraftStore.getState().splits;
    expect(splits).toHaveLength(2);
    expect(splits.reduce((sum, s) => sum + s.computedAmountCents, 0)).toBe(10000);
  });

  it("splitBillEqually works with guests", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 9000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    const splits = useDraftStore.getState().billSplits;
    expect(splits).toHaveLength(2);
    expect(splits.reduce((sum, s) => sum + s.computedAmountCents, 0)).toBe(9000);
  });

  it("selectPreviewDebts includes guest debt edges", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    useDraftStore.getState().setPayerFull("user-alice");
    const debts = selectPreviewDebts(useDraftStore.getState());
    expect(debts).toHaveLength(1);
    expect(debts[0]).toMatchObject({
      fromUserId: guestId,
      toUserId: "user-alice",
      amountCents: 5000,
    });
  });

  it("selectPreviewDebts handles mix of participants and guests (itemized)", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob", guestId]);
    useDraftStore.getState().setPayerFull("user-alice");
    const debts = selectPreviewDebts(useDraftStore.getState());
    // Bob and guest each owe alice for their share + service fee
    expect(debts.length).toBeGreaterThanOrEqual(1);
    const guestDebt = debts.find((d) => d.fromUserId === guestId);
    expect(guestDebt).toBeDefined();
    expect(guestDebt!.toUserId).toBe("user-alice");
  });

  it("getParticipantTotal includes guest shares", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    expect(useDraftStore.getState().getParticipantTotal(guestId)).toBe(5000);
  });

  it("getParticipantTotal works for guest IDs", () => {
    setup().createExpense("Test", "itemized");
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", guestId]);
    const guestTotal = useDraftStore.getState().getParticipantTotal(guestId);
    const aliceTotal = useDraftStore.getState().getParticipantTotal("user-alice");
    expect(guestTotal).toBeGreaterThan(0);
    expect(guestTotal + aliceTotal).toBe(useDraftStore.getState().getGrandTotal());
  });

  it("participant totals sum to grandTotal with guests and fees (invariant)", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().updateExpense({ fixedFees: 300 });
    useDraftStore.getState().addParticipant(userBob);
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob", guestId]);
    const grandTotal = useDraftStore.getState().getGrandTotal();
    const sum = ["user-alice", "user-bob", guestId].reduce(
      (s, id) => s + useDraftStore.getState().getParticipantTotal(id),
      0,
    );
    expect(sum).toBe(grandTotal);
  });
});

describe("participant and guest removal flows", () => {
  it("guest removal after itemized split shrinks splits to remaining participants", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", guestId]);
    expect(useDraftStore.getState().splits).toHaveLength(2);

    useDraftStore.getState().removeGuest(guestId);

    const { splits } = useDraftStore.getState();
    expect(splits).toHaveLength(1);
    expect(splits[0].userId).toBe("user-alice");
  });

  it("guest removal after single_amount billSplit shrinks billSplits to remaining participants", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    expect(useDraftStore.getState().billSplits).toHaveLength(2);

    useDraftStore.getState().removeGuest(guestId);

    const { billSplits } = useDraftStore.getState();
    expect(billSplits).toHaveLength(1);
    expect(billSplits[0].userId).toBe("user-alice");
  });

  it("removes a stale guest-key payer without touching registered-user payers", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 6000 });
    const guestId = s.addGuest("Diana");
    s.setPayerFull("user-alice");
    const registeredUserPayer = useDraftStore.getState().payers[0];
    const expenseId = useDraftStore.getState().expense!.id;
    useDraftStore.setState((state) => ({
      payers: [...state.payers, { expenseId, userId: guestId, amountCents: 3000 }],
    }));

    s.removeGuest(guestId);

    const { payers } = useDraftStore.getState();
    expect(payers).toEqual([registeredUserPayer]);
    expect(payers[0]).toBe(registeredUserPayer);
  });

  it("participant removal after itemized split removes that participant's splits", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    expect(useDraftStore.getState().splits).toHaveLength(2);

    useDraftStore.getState().removeParticipant("user-bob");

    const { splits } = useDraftStore.getState();
    expect(splits).toHaveLength(1);
    expect(splits[0].userId).toBe("user-alice");
  });

  it("atomically removes a departing participant's payer and allocations", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.updateExpense({ totalAmountInput: 10000 });
    s.addParticipant(userBob);
    s.splitBillEqually(["user-alice", "user-bob"]);
    s.setPayerAmount("user-alice", 5000);
    s.setPayerAmount("user-bob", 5000);
    const alicePayer = useDraftStore.getState().payers[0];

    s.removeParticipant("user-bob");

    const state = useDraftStore.getState();
    expect(state.participants.map((participant) => participant.id)).toEqual(["user-alice"]);
    expect(state.billSplits.map((split) => split.userId)).toEqual(["user-alice"]);
    expect(state.getParticipantTotal("user-bob")).toBe(0);
    expect(state.payers).toEqual([alicePayer]);
    expect(state.payers[0]).toBe(alicePayer);
  });

  it("participant removal preserves other participants' splits with correct amounts", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().addParticipant(userCarlos);
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);
    expect(useDraftStore.getState().splits).toHaveLength(3);

    useDraftStore.getState().removeParticipant("user-bob");

    const { splits } = useDraftStore.getState();
    expect(splits).toHaveLength(2);
    expect(splits.find((s) => s.userId === "user-bob")).toBeUndefined();
    const aliceSplit = splits.find((s) => s.userId === "user-alice");
    const carlosSplit = splits.find((s) => s.userId === "user-carlos");
    expect(aliceSplit).toBeDefined();
    expect(carlosSplit).toBeDefined();
    expect(aliceSplit!.computedAmountCents).toBe(3000);
    expect(carlosSplit!.computedAmountCents).toBe(3000);
  });

  it("selectPreviewDebts after participant removal reflects the remaining participant set", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().addParticipant(userCarlos);
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);
    useDraftStore.getState().setPayerFull("user-alice");

    useDraftStore.getState().removeParticipant("user-carlos");
    const debts = selectPreviewDebts(useDraftStore.getState());

    const { participants } = useDraftStore.getState();
    expect(participants.find((p) => p.id === "user-carlos")).toBeUndefined();
    expect(debts.find((d) => d.fromUserId === "user-carlos")).toBeUndefined();
    expect(debts.find((d) => d.toUserId === "user-carlos")).toBeUndefined();
    expect(debts).toHaveLength(1);
    expect(debts[0]).toMatchObject({ fromUserId: "user-bob", toUserId: "user-alice" });
  });

  it("removing all non-creator participants leaves only the creator", () => {
    setup().createExpense("Test", "itemized");
    useDraftStore.getState().addParticipant(userBob);
    useDraftStore.getState().addParticipant(userCarlos);
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    const itemId = useDraftStore.getState().items[0].id;
    useDraftStore.getState().assignItemsEqually([itemId], ["user-alice", "user-bob", "user-carlos"]);

    useDraftStore.getState().removeParticipant("user-bob");
    useDraftStore.getState().removeParticipant("user-carlos");

    const { participants, splits } = useDraftStore.getState();
    expect(participants).toHaveLength(1);
    expect(participants[0].id).toBe("user-alice");
    expect(splits.find((s) => s.userId === "user-bob")).toBeUndefined();
    expect(splits.find((s) => s.userId === "user-carlos")).toBeUndefined();
  });

  it("guest removal then re-add produces clean state with no stale references", () => {
    setup().createExpense("Test", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 10000 });
    const guestId = useDraftStore.getState().addGuest("Diana");
    useDraftStore.getState().splitBillEqually(["user-alice", guestId]);
    expect(useDraftStore.getState().billSplits).toHaveLength(2);

    useDraftStore.getState().removeGuest(guestId);
    const newGuestId = useDraftStore.getState().addGuest("Eduardo");
    useDraftStore.getState().splitBillEqually(["user-alice", newGuestId]);

    const { guests, billSplits } = useDraftStore.getState();
    expect(guests).toHaveLength(1);
    expect(guests[0].name).toBe("Eduardo");
    expect(billSplits).toHaveLength(2);
    expect(billSplits.find((s) => s.userId === guestId)).toBeUndefined();
    expect(billSplits.find((s) => s.userId === newGuestId)).toBeDefined();
  });
});

describe("createExpenseFromDm", () => {
  it("creates a single_amount expense with groupId and counterparty", () => {
    setup().createExpenseFromDm("dm-group-1", userBob);
    const { expense, participants } = useDraftStore.getState();

    expect(expense).not.toBeNull();
    expect(expense?.groupId).toBe("dm-group-1");
    expect(expense?.expenseType).toBe("single_amount");
    expect(expense?.serviceFeeBasisPoints).toBe(0);
    expect(participants).toHaveLength(2);
    expect(participants[0].id).toBe("user-alice");
    expect(participants[1].id).toBe("user-bob");
  });

  it("does nothing when currentUser is not set", () => {
    useDraftStore.getState().createExpenseFromDm("dm-group-1", userBob);
    const { expense } = useDraftStore.getState();
    expect(expense).toBeNull();
  });

  it("resets items, payers, splits, and guests", () => {
    const s = setup();
    s.createExpense("Old", "itemized");
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 5000, totalPriceCents: 5000 });
    s.addGuest("Guest");

    s.createExpenseFromDm("dm-group-1", userBob);
    const state = useDraftStore.getState();

    expect(state.items).toHaveLength(0);
    expect(state.guests).toHaveLength(0);
    expect(state.payers).toHaveLength(0);
    expect(state.splits).toHaveLength(0);
    expect(state.billSplits).toHaveLength(0);
    expect(selectPreviewDebts(state)).toHaveLength(0);
    expect(state.totalAmountInput).toBe(0);
  });
  it("starts named after the other person", () => {
    setup().createExpenseFromDm("dm-group-1", userBob);
    const { expense } = useDraftStore.getState();
    expect(expense?.title).toBe("Cobrança - Bob");
    expect(expense?.groupId).toBe("dm-group-1");
    expect(expense?.expenseType).toBe("single_amount");
  });

  it("allows setting amount after DM creation for quick-charge flow", () => {
    const s = setup();
    s.createExpenseFromDm("dm-group-1", userBob);
    s.updateExpense({ title: "Cobrança - Bob", totalAmountInput: 5000 });
    const allIds = useDraftStore.getState().participants.map((p) => p.id);
    s.splitBillEqually(allIds);
    const state = useDraftStore.getState();
    expect(state.totalAmountInput).toBe(5000);
    expect(state.billSplits).toHaveLength(2);
    expect(state.billSplits[0].computedAmountCents + state.billSplits[1].computedAmountCents).toBe(5000);
  });
});

describe("participant totals and preview debts", () => {
  it("participant totals add up to the grand total after the preview was read", () => {
    const s = setup();
    s.createExpense("Test", "itemized");
    s.addParticipant(userBob);
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const itemId = useDraftStore.getState().items[0].id;
    s.assignItemsEqually([itemId], ["user-alice", "user-bob"]);
    s.setPayerFull("user-alice");

    selectPreviewDebts(useDraftStore.getState());

    const state = useDraftStore.getState();
    expect(state.getParticipantTotal("user-alice") + state.getParticipantTotal("user-bob")).toBe(state.getGrandTotal());
  });

  it("the preview follows a changed split", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.addParticipant(userBob);
    s.updateExpense({ totalAmountInput: 10000 });
    s.splitBillEqually(["user-alice", "user-bob"]);
    s.setPayerFull("user-alice");
    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([
      { fromUserId: "user-bob", toUserId: "user-alice", amountCents: 5000 },
    ]);

    s.splitBillByFixed([
      { userId: "user-alice", amountCents: 7000 },
      { userId: "user-bob", amountCents: 3000 },
    ]);

    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([
      { fromUserId: "user-bob", toUserId: "user-alice", amountCents: 3000 },
    ]);
  });

  it("the preview is empty after a reset", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.addParticipant(userBob);
    s.updateExpense({ totalAmountInput: 10000 });
    s.splitBillEqually(["user-alice", "user-bob"]);
    s.setPayerFull("user-alice");

    expect(selectPreviewDebts(useDraftStore.getState())).toHaveLength(1);

    useDraftStore.getState().reset();
    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([]);
  });

  it("selectPreviewDebts and participant totals agree on consumption for itemized with fees", () => {
    const s = setup();
    s.createExpense("Jantar", "itemized");
    s.addParticipant(userBob);
    s.addParticipant(userCarlos);
    s.updateExpense({ serviceFeeBasisPoints: 1000, fixedFees: 300 });
    s.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 6000, totalPriceCents: 6000 });
    s.addItem({ description: "Drinks", quantity: 1000, unitPriceCents: 3000, totalPriceCents: 3000 });
    const items = useDraftStore.getState().items;
    s.assignItemsEqually([items[0].id], ["user-alice", "user-bob", "user-carlos"]);
    s.assignItemsEqually([items[1].id], ["user-alice", "user-bob"]);
    s.setPayerFull("user-alice");

    const debts = selectPreviewDebts(useDraftStore.getState());
    const state = useDraftStore.getState();
    const totalShares = state.participants.reduce((sum, p) => sum + state.getParticipantTotal(p.id), 0);
    expect(totalShares).toBe(state.getGrandTotal());

    const totalDebtsOwed = debts.reduce((sum, d) => sum + d.amountCents, 0);
    const aliceShare = state.getParticipantTotal("user-alice");
    const alicePaid = state.getGrandTotal();
    expect(totalDebtsOwed).toBe(alicePaid - aliceShare);
  });

  it("selectPreviewDebts is empty when everyone paid exactly their share", () => {
    const s = setup();
    s.createExpense("Test", "single_amount");
    s.addParticipant(userBob);
    s.updateExpense({ totalAmountInput: 10000 });
    s.splitBillEqually(["user-alice", "user-bob"]);
    s.splitPaymentEqually(["user-alice", "user-bob"]);

    expect(selectPreviewDebts(useDraftStore.getState())).toEqual([]);
  });
});

describe("hydrateFromDetail", () => {
  it("hydrates an itemized detail with participants, guest, items, payers and occurredOn", () => {
    setup();
    const current = makeVersion({
      merchantName: "Cantina do Zé",
      payload: {
        items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 10000, totalPriceCents: 10000 }],
        participants: [
          { kind: "user", userId: "user-alice" },
          { kind: "guest", guestId: "guest-uuid-1", displayName: "Maria" },
        ],
        shares: [5500, 5500],
        payers: [{ participantIndex: 0, amountCents: 11000 }],
        itemAssignments: [
          { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
          { itemIndex: 0, participantIndex: 1, amountCents: 5000 },
        ],
      },
    });
    const detail: ExpenseDetail = {
      expense: {
        id: "exp-detail-1",
        groupId: "group-1",
        creatorId: "user-alice",
        status: "active",
        currentVersionNo: 2,
        lastRecordedVersionNo: 2,
        occurredOn: "2026-08-30",
        createdAt: "2026-08-30T10:00:00Z",
        deletedAt: null,
        deletedBy: null,
      },
      current,
      versions: [current],
      participants: [makeUserParticipant(0, 5500, 11000), makeGuestParticipant(1, 5500)],
      group: { id: "group-1", name: "Amigos", kind: "group" },
    };

    useDraftStore.getState().hydrateFromDetail(detail, [makeMember("user-alice", "Alice Silva")]);

    const state = useDraftStore.getState();
    expect(state.expense).toMatchObject({
      id: "exp-detail-1",
      groupId: "group-1",
      title: "Jantar",
      merchantName: "Cantina do Zé",
      serviceFeeBasisPoints: 1000,
    });
    expect(state.getGrandTotal()).toBe(11000);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({ description: "Pizza", quantity: 1000, totalPriceCents: 10000 });
    expect(state.items[0].id).toMatch(/^local_/);
    expect(state.participants.map((p) => p.id)).toEqual(["user-alice"]);
    expect(state.guests).toEqual([{ id: "guest-uuid-1", name: "Maria", remoteId: "guest-uuid-1" }]);
    expect(state.payers).toEqual([{ expenseId: "exp-detail-1", userId: "user-alice", amountCents: 11000 }]);
    expect(state.splits).toHaveLength(2);
    expect(state.splits.map((s) => [s.userId, s.computedAmountCents])).toEqual([
      ["user-alice", 5000],
      ["guest-uuid-1", 5000],
    ]);
    expect(state.billSplits).toEqual([
      { userId: "user-alice", splitType: "fixed", value: 5500, computedAmountCents: 5500 },
      { userId: "guest-uuid-1", splitType: "fixed", value: 5500, computedAmountCents: 5500 },
    ]);
    expect(state.totalAmountInput).toBe(0);
    expect(state.occurredOn).toBe("2026-08-30");
    expect(state.getParticipantTotal("guest-uuid-1")).toBe(5500);
  });

  it("hydrates a single_amount detail into billSplits and totalAmountInput", () => {
    setup();
    const current = makeVersion({
      occurredOn: "2026-09-02",
      title: "Aluguel",
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 10000,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: "user-alice" },
          { kind: "user", userId: "user-bob" },
        ],
        shares: [4000, 6000],
        payers: [{ participantIndex: 0, amountCents: 10000 }],
        itemAssignments: null,
      },
    });
    const detail: ExpenseDetail = {
      expense: {
        id: "exp-detail-2",
        groupId: "group-2",
        creatorId: "user-alice",
        status: "active",
        currentVersionNo: 1,
        lastRecordedVersionNo: 1,
        occurredOn: "2026-09-02",
        createdAt: "2026-09-02T10:00:00Z",
        deletedAt: null,
        deletedBy: null,
      },
      current,
      versions: [current],
      participants: [
        makeUserParticipant(0, 4000, 10000),
        makeUserParticipant(1, 6000, 0, {
          id: "user-bob",
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        }),
      ],
      group: { id: "group-2", name: "Casa", kind: "group" },
    };

    useDraftStore.getState().hydrateFromDetail(detail, []);

    const state = useDraftStore.getState();
    expect(state.totalAmountInput).toBe(10000);
    expect(state.splits).toEqual([]);
    expect(state.billSplits.map((b) => [b.userId, b.computedAmountCents])).toEqual([
      ["user-alice", 4000],
      ["user-bob", 6000],
    ]);
    expect(state.occurredOn).toBe("2026-09-02");
    expect(state.getParticipantTotal("user-bob")).toBe(6000);
  });

  it("distributes items equally when an itemized detail has no itemAssignments", () => {
    setup();
    const current = makeVersion({
      totalCents: 5000,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [{ description: "Petisco", quantityMilliunits: 1000, unitPriceCents: 5000, totalPriceCents: 5000 }],
        participants: [
          { kind: "user", userId: "user-alice" },
          { kind: "user", userId: "user-bob" },
        ],
        shares: [2500, 2500],
        payers: [{ participantIndex: 0, amountCents: 5000 }],
        itemAssignments: null,
      },
    });
    const detail: ExpenseDetail = {
      expense: {
        id: "exp-detail-3",
        groupId: "group-1",
        creatorId: "user-alice",
        status: "active",
        currentVersionNo: 1,
        lastRecordedVersionNo: 1,
        occurredOn: "2026-08-30",
        createdAt: "2026-08-30T10:00:00Z",
        deletedAt: null,
        deletedBy: null,
      },
      current,
      versions: [current],
      participants: [
        makeUserParticipant(0, 2500, 5000),
        makeUserParticipant(1, 2500, 0, {
          id: "user-bob",
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        }),
      ],
      group: { id: "group-1", name: "Amigos", kind: "group" },
    };

    useDraftStore.getState().hydrateFromDetail(detail, []);

    const state = useDraftStore.getState();
    expect(state.splits.map((s) => [s.userId, s.computedAmountCents])).toEqual([
      ["user-alice", 2500],
      ["user-bob", 2500],
    ]);
    expect(state.getParticipantTotal("user-alice")).toBe(2500);
  });

  it("backfills a participant profile from the group members when the detail snapshot has none", () => {
    setup();
    const current = makeVersion({
      totalCents: 1000,
      payload: {
        items: [],
        participants: [{ kind: "user", userId: "user-bob" }],
        shares: [1000],
        payers: [{ participantIndex: 0, amountCents: 1000 }],
        itemAssignments: null,
      },
    });
    const detail: ExpenseDetail = {
      expense: {
        id: "exp-detail-4",
        groupId: "group-1",
        creatorId: "user-bob",
        status: "active",
        currentVersionNo: 1,
        lastRecordedVersionNo: 1,
        occurredOn: "2026-08-30",
        createdAt: "2026-08-30T10:00:00Z",
        deletedAt: null,
        deletedBy: null,
      },
      current,
      versions: [current],
      participants: [{ participantIndex: 0, kind: "user", shareCents: 1000, paidCents: 1000, user: null, guest: null }],
      group: { id: "group-1", name: "Amigos", kind: "group" },
    };

    useDraftStore.getState().hydrateFromDetail(detail, [makeMember("user-bob", "Bob Santos")]);

    expect(useDraftStore.getState().participants[0]).toMatchObject({
      id: "user-bob",
      name: "Bob Santos",
      handle: "bob",
    });
  });
});

describe("occurredOn and draft persistence", () => {
  it("setOccurredOn stores the wizard date and reset clears it", () => {
    setup();
    useDraftStore.getState().setOccurredOn("2026-09-06");
    expect(useDraftStore.getState().occurredOn).toBe("2026-09-06");

    useDraftStore.getState().reset();
    expect(useDraftStore.getState().occurredOn).toBeNull();
  });

  it("createExpense starts a new draft with a null occurredOn", () => {
    setup();
    useDraftStore.getState().setOccurredOn("2026-09-06");

    useDraftStore.getState().createExpense("Nova", "single_amount");

    expect(useDraftStore.getState().occurredOn).toBeNull();
  });

  it("persists the wizard draft to the project-scoped localStorage key and clears it on reset", () => {
    setup();
    useDraftStore.getState().createExpense("Rascunho", "single_amount");
    useDraftStore.getState().updateExpense({ totalAmountInput: 4200 });
    useDraftStore.getState().setOccurredOn("2026-09-06");

    const persisted = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}");
    expect(persisted.state.occurredOn).toBe("2026-09-06");
    expect(persisted.state.totalAmountInput).toBe(4200);
    expect(persisted.state.receiptAccessKey).toBe(useDraftStore.getState().receiptAccessKey);
    expect(persisted.state.currentUser).toBeUndefined();

    useDraftStore.getState().reset();
    const cleared = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}");
    expect(cleared.state.expense).toBeNull();
    expect(cleared.state.occurredOn).toBeNull();
  });
});

describe("pending create", () => {
  function freezeWizardCreate(): PendingCreate {
    const store = setup();
    store.createExpense("Jantar", "single_amount");
    store.updateExpense({ totalAmountInput: 10000 });
    store.addParticipant(userBob);
    store.splitBillEqually(["user-alice", "user-bob"]);
    store.setPayerFull("user-alice");
    store.setOccurredOn("2026-09-06");

    const state = useDraftStore.getState();
    const built = buildExpensePayload(state, "2026-09-06");
    if (!built.ok) throw new Error(built.issue.code);
    const pending: PendingCreate = {
      clientId: state.draftKey,
      sent: { ...built.value, target: { kind: "existing", groupId: "group-1" } },
    };
    useDraftStore.getState().setPendingCreate(pending);
    return pending;
  }

  it("persists the frozen create and restores the draft key from it on hydration", () => {
    const pending = freezeWizardCreate();

    const persisted = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}");
    expect(persisted.state.pendingCreate.clientId).toBe(pending.clientId);

    const hydrated = useDraftStore.persist
      .getOptions()
      .merge?.({ pendingCreate: pending, draftKey: "stale-key" }, useDraftStore.getState());
    expect(hydrated?.draftKey).toBe(pending.clientId);
  });

  it("sends a bill frozen before discounts existed without one", async () => {
    freezeWizardCreate();
    const { version, state } = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}");
    delete state.pendingCreate.sent.header.discountCents;
    useDraftStore.setState(useDraftStore.getInitialState(), true);
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version, state }));

    await useDraftStore.persist.rehydrate();

    expect(useDraftStore.getState().pendingCreate?.sent.header).toMatchObject({ totalCents: 10000, discountCents: 0 });
  });

  it("opens a draft kept since before discounts existed without one", async () => {
    setup().createExpense("Churrasco", "itemized");
    useDraftStore
      .getState()
      .addItem({ description: "Picanha", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    const { version, state } = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}");
    delete state.expense.discountCents;
    useDraftStore.setState(useDraftStore.getInitialState(), true);
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version, state }));

    await useDraftStore.persist.rehydrate();

    expect(useDraftStore.getState().expense).toMatchObject({ title: "Churrasco", discountCents: 0 });
    expect(useDraftStore.getState().getGrandTotal()).toBe(11000);
  });

  it("ignores edits to the draft while a create is frozen", () => {
    const pending = freezeWizardCreate();
    const { expense, guests } = useDraftStore.getState();

    useDraftStore.getState().updateExpense({ totalAmountInput: 99900 });
    expect(useDraftStore.getState().addGuest("Carla")).toBe("");
    expect(useDraftStore.getState().setPayerFull("user-bob")).toBeNull();

    expect(useDraftStore.getState().expense).toBe(expense);
    expect(useDraftStore.getState().guests).toBe(guests);
    expect(useDraftStore.getState().pendingCreate).toBe(pending);
  });

  it("reset discards the frozen create", () => {
    freezeWizardCreate();

    useDraftStore.getState().reset();

    expect(useDraftStore.getState().pendingCreate).toBeNull();
  });

  it("discarding a frozen create clears it, so the next create gets a new client id", () => {
    const pending = freezeWizardCreate();

    useDraftStore.getState().reset();

    const { pendingCreate, draftKey } = useDraftStore.getState();
    expect(pendingCreate).toBeNull();
    expect(draftKey).not.toBe(pending.clientId);
  });

  it("rotateDraftKey gives the draft new ids for its bill and its group", () => {
    const { draftKey, createGroupId } = useDraftStore.getState();

    useDraftStore.getState().rotateDraftKey();

    expect(useDraftStore.getState().draftKey).not.toBe(draftKey);
    expect(useDraftStore.getState().createGroupId).not.toBe(createGroupId);
  });

  it("gives every bill that starts its own ids", () => {
    const spoken = {
      title: "Gelo",
      amountCents: 4870,
      expenseType: "single_amount" as const,
      items: [],
      participants: [],
      merchantName: null,
    };
    const ids = [
      () => setup().createExpense("Aluguel", "single_amount"),
      () => setup().createExpense("Mercado", "single_amount"),
      () => setup().createExpenseFromDm("dm-group-1", userBob),
      () => setup().hydrateFromVoice(spoken),
      () => useDraftStore.getState().reset(),
    ].flatMap((start) => {
      start();
      const { draftKey, createGroupId } = useDraftStore.getState();
      return [draftKey, createGroupId];
    });

    expect(new Set(ids).size).toBe(10);
  });

  it("opens in another tab under the ids it will be saved with", async () => {
    setup().createExpense("Rascunho", "single_amount");
    const { draftKey, createGroupId } = useDraftStore.getState();
    const stored = localStorage.getItem(DRAFT_STORAGE_KEY) ?? "";
    useDraftStore.setState(useDraftStore.getInitialState(), true);
    localStorage.setItem(DRAFT_STORAGE_KEY, stored);

    await useDraftStore.persist.rehydrate();

    expect(useDraftStore.getState()).toMatchObject({ draftKey, createGroupId });
    expect(useDraftStore.getInitialState().draftKey).not.toBe(draftKey);
  });

  it("restores nothing from a draft saved by another version of the app", async () => {
    const pending = freezeWizardCreate();
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ version: 4, state: { pendingCreate: pending, totalAmountInput: 5_000 } }),
    );
    useDraftStore.setState(useDraftStore.getInitialState(), true);

    await useDraftStore.persist.rehydrate();

    expect(useDraftStore.getState().pendingCreate).toBeNull();
    expect(useDraftStore.getState().totalAmountInput).toBe(0);
  });
});
