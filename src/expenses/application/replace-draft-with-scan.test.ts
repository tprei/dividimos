import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userAlice } from "@/test/fixtures";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { ItemDivisionValue } from "@/expenses/domain/item-division";
import type { ScannedReceipt } from "../domain/receipt";
import { buildScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import { replaceDraftWithScan } from "./replace-draft-with-scan";

function simulateScanConfirm(
  result: ScannedReceipt,
  receiptAccessKey: string | null = null,
  divisions: Record<number, ItemDivisionValue> = {},
  occurredOn = "2026-09-10",
) {
  const candidate = buildScanDraftCandidate({
    result,
    occurredOn,
    groupId: null,
    participants: [userAlice],
    creatorId: userAlice.id,
    nowIso: "2026-09-10T12:00:00.000Z",
  });
  replaceDraftWithScan(candidate);
  if (receiptAccessKey) {
    useDraftStore.setState({ receiptAccessKey });
  }
  const addedItems = useDraftStore.getState().items;
  for (const [indexText, division] of Object.entries(divisions)) {
    const item = addedItems[Number(indexText)];
    if (item) useDraftStore.getState().setItemDivision(item.id, division);
  }
}

const sampleResult: ScannedReceipt = {
  merchant: "Bar do Zé",
  items: [
    {
      description: "Cerveja Brahma 600ml",
      quantity: 2000,
      unitPriceCents: 1200,
      totalCents: 2400,
    },
    {
      description: "Picanha 400g",
      quantity: 1000,
      unitPriceCents: 4500,
      totalCents: 4500,
    },
  ],
  printedSubtotalCents: 0,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 690, percentBasisPoints: 1_000 }],
  totalCents: 6900,
};

beforeEach(() => {
  useDraftStore.getState().reset();
  useDraftStore.setState({ currentUser: null });
});

afterEach(() => {
  useDraftStore.getState().reset();
  useDraftStore.setState({ currentUser: null });
});

describe("scan confirm → bill store integration", () => {
  it("creates an itemized expense with merchant name", () => {
    simulateScanConfirm(sampleResult);
    const { expense } = useDraftStore.getState();
    expect(expense).not.toBeNull();
    expect(expense!.expenseType).toBe("itemized");
    expect(expense!.title).toBe("Bar do Zé");
    expect(expense!.merchantName).toBe("Bar do Zé");
  });

  it("sets service fee from OCR result", () => {
    simulateScanConfirm(sampleResult);
    const { expense } = useDraftStore.getState();
    expect(expense!.serviceFeeBasisPoints).toBe(1000);
  });

  it("keeps the scanned receipt key with the draft", () => {
    const receiptAccessKey = "12345678901234567890123456789012345678901234";
    simulateScanConfirm(sampleResult, receiptAccessKey);
    expect(useDraftStore.getState().receiptAccessKey).toBe(receiptAccessKey);
  });

  it("populates all scanned items in the store", () => {
    simulateScanConfirm(sampleResult);
    const { items } = useDraftStore.getState();
    expect(items).toHaveLength(2);
    expect(items[0].description).toBe("Cerveja Brahma 600ml");
    expect(items[0].quantity).toBe(2000);
    expect(items[0].unitPriceCents).toBe(1200);
    expect(items[0].totalPriceCents).toBe(2400);
    expect(items[1].description).toBe("Picanha 400g");
    expect(items[1].quantity).toBe(1000);
    expect(items[1].unitPriceCents).toBe(4500);
    expect(items[1].totalPriceCents).toBe(4500);
  });

  it("adds current user as participant", () => {
    simulateScanConfirm(sampleResult);
    const { participants } = useDraftStore.getState();
    expect(participants).toHaveLength(1);
    expect(participants[0].id).toBe("user-alice");
  });

  it("uses fallback title when merchant is null", () => {
    simulateScanConfirm({
      ...sampleResult,
      merchant: null,
    });
    const { expense } = useDraftStore.getState();
    expect(expense!.title).toBe("Nota escaneada");
    expect(expense!.merchantName).toBeNull();
  });

  it("handles zero service fee", () => {
    simulateScanConfirm({
      ...sampleResult,
      adjustments: [],
    });
    const { expense } = useDraftStore.getState();
    expect(expense!.serviceFeeBasisPoints).toBe(0);
  });

  it("handles single item result", () => {
    simulateScanConfirm({
      merchant: "Padaria",
      items: [
        {
          description: "Pão francês",
          quantity: 10000,
          unitPriceCents: 50,
          totalCents: 500,
        },
      ],
      printedSubtotalCents: 0,
      adjustments: [],
      totalCents: 500,
    });
    const { items } = useDraftStore.getState();
    expect(items).toHaveLength(1);
    expect(items[0].description).toBe("Pão francês");
    expect(items[0].quantity).toBe(10000);
    expect(items[0].totalPriceCents).toBe(500);
  });

  it("grand total reflects scanned items with service fee", () => {
    simulateScanConfirm(sampleResult);
    const store = useDraftStore.getState();
    expect(store.getGrandTotal()).toBe(7590);
  });

  it("applies divisions to items in scan order and preserves the date", () => {
    const divisions: Record<number, ItemDivisionValue> = {
      0: {
        mode: "equal",
        shares: [{ participantId: userAlice.id, cents: 2400 }],
      },
      1: {
        mode: "fixed",
        shares: [{ participantId: userAlice.id, cents: 4500 }],
      },
    };

    simulateScanConfirm(sampleResult, null, divisions, "2026-09-09");

    const store = useDraftStore.getState();
    expect(store.occurredOn).toBe("2026-09-09");
    expect(store.splits).toHaveLength(2);
    expect(store.splits.map((split) => [split.itemId, split.computedAmountCents])).toEqual([
      [store.items[0].id, 2400],
      [store.items[1].id, 4500],
    ]);
  });
});
