import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { buildExpensePayload } from "@/expenses/domain/draft-to-expense";
import type { ScannedReceipt } from "./receipt";
import type { Person } from "@/people/domain/person";
import { buildScanDraftCandidate } from "./scan-to-draft";
import { replaceDraftWithScan } from "@/expenses/application/replace-draft-with-scan";

const userAlice: Person = {
  id: "user-alice",
  handle: "alice",
  name: "Alice Silva",
  avatarUrl: null,
  isBot: false,
};

const userBob: Person = {
  id: "user-bob",
  handle: "bob",
  name: "Bob Santos",
  avatarUrl: null,
  isBot: false,
};

const sampleOcrResult: ScannedReceipt = {
  merchant: "Bar do Zé",
  items: [
    {
      description: "Cerveja Brahma 600ml",
      quantity: 2000,
      unitPriceCents: 1200,
      totalCents: 2400,
      icon: "beer",
    },
    {
      description: "Picanha 400g",
      quantity: 1000,
      unitPriceCents: 4500,
      totalCents: 4500,
    },
  ],
  printedSubtotalCents: 6900,
  adjustments: [
    { label: "Serviço 10%", kind: "service_fee", amountCents: 690, percentBasisPoints: 1_000 },
    { label: "Couvert", kind: "cover", amountCents: 200, percentBasisPoints: 0 },
  ],
  totalCents: 7790, // 6900 + 690 (10%) + 200 = 7790
};

describe("scan-replacement & scan-commit", () => {
  beforeEach(() => {
    localStorage.clear();
    useDraftStore.getState().reset();
    useDraftStore.setState({ currentUser: userAlice });
  });

  afterEach(() => {
    localStorage.clear();
    useDraftStore.getState().reset();
    useDraftStore.setState({ currentUser: null });
  });

  it("seeds single_amount draft and commits replacement in exactly ONE store transition and localStorage snapshot", () => {
    // 1. Seed complete single_amount draft
    const store = useDraftStore.getState();
    store.createExpense("Aluguel Antigo", "single_amount", undefined, "group-1");
    store.updateExpense({ totalAmountInput: 150000 });
    store.addParticipant(userAlice);
    store.splitBillEqually([userAlice.id]);
    store.setPayerFull(userAlice.id);
    store.setOccurredOn("2026-09-01");

    const oldDraftKey = useDraftStore.getState().draftKey;
    const oldExpenseId = useDraftStore.getState().expense?.id;
    expect(oldDraftKey).toBeDefined();

    // Verify localStorage has the old draft
    const oldPersistedJson = localStorage.getItem(useDraftStore.persist.getOptions().name ?? "");
    expect(oldPersistedJson).not.toBeNull();
    const oldPersisted = JSON.parse(oldPersistedJson!);
    expect(oldPersisted.state.expense.expenseType).toBe("single_amount");
    expect(oldPersisted.state.totalAmountInput).toBe(150000);

    // 2. Build candidate from OCR
    const candidate = buildScanDraftCandidate({
      result: sampleOcrResult,
      occurredOn: "2026-09-17",
      groupId: "group-1",
      participants: [userAlice, userBob],
      creatorId: userAlice.id,
      nowIso: "2026-09-17T12:00:00Z",
    });

    // 3. Attach store subscriber to count transitions
    let storeTransitions = 0;
    const unsubscribe = useDraftStore.subscribe(() => {
      storeTransitions++;
    });

    // 4. Commit replacement
    replaceDraftWithScan(candidate);
    unsubscribe();

    // Exactly ONE transition
    expect(storeTransitions).toBe(1);

    // Verify store state immediately matches candidate completely
    const nextState = useDraftStore.getState();
    expect(nextState.expense).not.toBeNull();
    expect(nextState.expense!.id).toBe(candidate.expense.id);
    expect(nextState.expense!.id).not.toBe(oldExpenseId);
    expect(nextState.expense!.expenseType).toBe("itemized");
    expect(nextState.expense!.title).toBe("Bar do Zé");
    expect(nextState.expense!.merchantName).toBe("Bar do Zé");
    expect(nextState.expense!.groupId).toBe("group-1");
    expect(nextState.expense!.serviceFeeBasisPoints).toBe(1000);
    expect(nextState.expense!.fixedFees).toBe(200);
    expect(nextState.occurredOn).toBe("2026-09-17");
    expect(nextState.totalAmountInput).toBe(0);
    expect(nextState.items).toHaveLength(2);
    expect(nextState.items[0].totalPriceCents).toBe(2400);
    expect(nextState.items[1].totalPriceCents).toBe(4500);
    expect(nextState.participants).toHaveLength(2);
    expect(nextState.guests).toEqual([]);
    expect(nextState.payers).toEqual([]);
    expect(nextState.splits).toEqual([]);
    expect(nextState.billSplits).toEqual([]);
    expect(nextState.draftKey).not.toBe(oldDraftKey);
    expect(nextState.receiptAccessKey).toBeNull();

    // Verify localStorage snapshot reflects the new complete state without intermediate states
    const nextPersistedJson = localStorage.getItem(useDraftStore.persist.getOptions().name ?? "");
    expect(nextPersistedJson).not.toBeNull();
    const nextPersisted = JSON.parse(nextPersistedJson!);
    expect(nextPersisted.state.expense.expenseType).toBe("itemized");
    expect(nextPersisted.state.items).toHaveLength(2);
    expect(nextPersisted.state.occurredOn).toBe("2026-09-17");
    expect(nextPersisted.state.payers).toEqual([]);
    expect(nextPersisted.state.splits).toEqual([]);
    expect(nextPersisted.state.billSplits).toEqual([]);
    expect(nextPersisted.state.totalAmountInput).toBe(0);
  });

  it("leaves payload unchanged along the cancelled path", () => {
    // Seed existing draft
    const store = useDraftStore.getState();
    store.createExpense("Almoço Existente", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.addParticipant(userAlice);
    store.splitBillEqually([userAlice.id]);
    store.setPayerFull(userAlice.id);
    store.setOccurredOn("2026-09-15");

    const prePayload = buildExpensePayload(useDraftStore.getState(), "2026-09-15");
    expect(prePayload.ok).toBe(true);

    // Build candidate (review stage)
    const candidate = buildScanDraftCandidate({
      result: sampleOcrResult,
      occurredOn: "2026-09-17",
      groupId: null,
      participants: [userAlice],
      creatorId: userAlice.id,
      nowIso: "2026-09-17T12:00:00Z",
    });
    expect(candidate.items).toHaveLength(2);

    // Cancelled path: candidate is dropped, no commit
    const postPayload = buildExpensePayload(useDraftStore.getState(), "2026-09-15");
    expect(postPayload.ok).toBe(true);
    expect(postPayload).toEqual(prePayload);
  });

  it("starts the draft with the voucher and the fee printed only in reais", () => {
    const candidate = buildScanDraftCandidate({
      result: {
        merchant: "Keeta",
        items: [{ description: "Picadinho de Carne", quantity: 1000, unitPriceCents: 4500, totalCents: 4500 }],
        printedSubtotalCents: 4500,
        adjustments: [
          { label: "Voucher/promo code", kind: "discount", amountCents: 2500, percentBasisPoints: 0 },
          { label: "Service fee", kind: "service_fee", amountCents: 199, percentBasisPoints: 0 },
        ],
        totalCents: 2199,
      },
      occurredOn: "2026-12-29",
      groupId: null,
      participants: [userAlice],
      creatorId: userAlice.id,
      nowIso: "2026-12-29T12:00:00Z",
    });

    expect(candidate.expense).toMatchObject({ serviceFeeBasisPoints: 0, fixedFees: 199, discountCents: 2500 });
  });

  it("builds valid expense payload on committed state with items-derived total", () => {
    const candidate = buildScanDraftCandidate({
      result: sampleOcrResult,
      occurredOn: "2026-09-17",
      groupId: null,
      participants: [userAlice, userBob],
      creatorId: userAlice.id,
      nowIso: "2026-09-17T12:00:00Z",
    });

    replaceDraftWithScan(candidate);

    const store = useDraftStore.getState();
    expect(store.items).toHaveLength(2);

    // Assign items and payer to make the draft payload complete
    store.assignItemsEqually([store.items[0].id], [userAlice.id, userBob.id]);
    store.assignItemsEqually([store.items[1].id], [userAlice.id]);
    store.setPayerFull(userAlice.id);

    const result = buildExpensePayload(useDraftStore.getState(), store.occurredOn!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Items total: 2400 + 4500 = 6900
    // 10% fee on 6900 = 690
    // Fixed fee = 200
    // Grand total = 7790
    expect(result.value.header.expenseType).toBe("itemized");
    expect(result.value.header.totalCents).toBe(7790);
    expect(result.value.header.serviceFeeBasisPoints).toBe(1000);
    expect(result.value.header.fixedFeeCents).toBe(200);
    expect(result.value.header.title).toBe("Bar do Zé");
    expect(result.value.payload.items).toHaveLength(2);
    expect(result.value.payload.items[0].totalPriceCents).toBe(2400);
    expect(result.value.payload.items[1].totalPriceCents).toBe(4500);
    expect(result.value.payload.items.map((item) => item.icon)).toEqual(["beer", undefined]);
  });
});
