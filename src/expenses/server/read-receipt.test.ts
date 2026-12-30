import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScannedReceipt } from "../domain/receipt";
import {
  computeExpenseLineTotalCents,
  parseExpenseQuantity,
} from "@/shared/kernel/quantity";
import { brandExpenseCents } from "@/shared/kernel/cents";

// Mock the @google/genai module
const mockGenerateContent = vi.fn();
vi.mock("@google/genai", () => {
  return {
    GoogleGenAI: class {
      models = { generateContent: mockGenerateContent };
    },
  };
});

// Import after mocking
const { parseReceiptImage } = await import("./read-receipt");

describe("parseReceiptImage", () => {
  const fakeBase64 = "aW1hZ2VkYXRh";
  const fakeMimeType = "image/jpeg";
  const fakeApiKey = "test-api-key";

  const validResult: ScannedReceipt = {
    merchant: "Restaurante Bom Sabor",
    items: [
      {
        description: "Cerveja Brahma 600ml",
        quantity: 2,
        unitPriceCents: 1200,
        totalCents: 2400,
        splitMode: "shared",
      },
      {
        description: "Picanha 400g",
        quantity: 1,
        unitPriceCents: 5800,
        totalCents: 5800,
        splitMode: "per_unit",
      },
    ],
    printedSubtotalCents: 8200,
    adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 820, percentBasisPoints: 1000 }],
    totalCents: 9020,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns structured receipt data from Gemini response", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validResult),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result).toEqual(validResult);
  });

  it("keeps every printed line in order, without a free delivery or a line it cannot read", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ...validResult,
        adjustments: [
          { label: " Voucher/promo code ", kind: "discount", amountCents: 2500, percentBasisPoints: 0 },
          { label: "Delivery fee", kind: "delivery_fee", amountCents: 0, percentBasisPoints: 0 },
          { label: "Subtotal", kind: "subtotal", amountCents: 8200, percentBasisPoints: 0 },
          { label: "Couvert", kind: "cover", amountCents: 12.5, percentBasisPoints: 0 },
          { label: "Service fee", kind: "service_fee", amountCents: 199 },
        ],
        totalCents: 5899,
      }),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.adjustments).toEqual([
      { label: "Voucher/promo code", kind: "discount", amountCents: 2500, percentBasisPoints: 0 },
      { label: "Service fee", kind: "service_fee", amountCents: 199, percentBasisPoints: 0 },
    ]);
    expect(result.printedSubtotalCents).toBe(8200);
    expect(result.totalCents).toBe(5899);
  });

  it("passes the image as inline data to Gemini", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validResult),
    });

    await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(mockGenerateContent).toHaveBeenCalledOnce();
    const callArgs = mockGenerateContent.mock.calls[0][0];
    expect(callArgs.model).toBe("gemini-2.5-flash-lite");
    const parts = callArgs.contents[0].parts;
    expect(parts[0].inlineData).toEqual({
      mimeType: fakeMimeType,
      data: fakeBase64,
    });
  });

  it("uses structured output with JSON response type", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validResult),
    });

    await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    const callArgs = mockGenerateContent.mock.calls[0][0];
    expect(callArgs.config.responseMimeType).toBe("application/json");
    expect(callArgs.config.responseSchema).toBeDefined();
    expect(callArgs.config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(callArgs.config.temperature).toBe(0);
  });

  it("keeps a known item icon and drops one outside the closed set", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ...validResult,
        items: [
          { ...validResult.items[0], icon: "beer" },
          { ...validResult.items[1], icon: "caviar" },
        ],
      }),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items.map((item) => item.icon)).toEqual(["beer", undefined]);
  });

  it("returns the split mode the model gave each line", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ...validResult,
        items: [
          { ...validResult.items[0], splitMode: "per_unit" },
          { ...validResult.items[1], splitMode: "shared" },
        ],
      }),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items.map((item) => item.splitMode)).toEqual(["per_unit", "shared"]);
  });

  it("keeps a line with a missing or unknown split mode as per unit", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ...validResult,
        items: [
          { description: "Chopp", quantity: 2, unitPriceCents: 1000, totalCents: 2000 },
          { description: "Porção", quantity: 2, unitPriceCents: 3000, totalCents: 6000, splitMode: "half" },
        ],
      }),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items.map((item) => [item.description, item.splitMode])).toEqual([
      ["Chopp", "per_unit"],
      ["Porção", "per_unit"],
    ]);
  });

  it("keeps the split mode of a line whose unit price is recomputed", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ...validResult,
        items: [{ description: "Porção", quantity: 2, unitPriceCents: 1, totalCents: 2000, splitMode: "shared" }],
      }),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items).toEqual([
      { description: "Porção", quantity: 2, unitPriceCents: 1000, totalCents: 2000, splitMode: "shared" },
    ]);
  });

  it("keeps the printed line total and derives the unit price when the printed unit price is not usable", async () => {
    const resultWithFloats = {
      merchant: "Test",
      items: [
        {
          description: "Item A",
          quantity: 1,
          unitPriceCents: 1250.7,
          totalCents: 1251,
        },
      ],
      adjustments: [{ label: "Serviço", kind: "service_fee", amountCents: 125, percentBasisPoints: 1000 }],
      totalCents: 1376,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(resultWithFloats),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.totalCents).toBe(1376);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      description: "Item A",
      quantity: 1,
      unitPriceCents: 1251,
      totalCents: 1251,
      splitMode: "per_unit",
    });
  });

  it("drops an item with zero/negative quantity instead of clamping it", async () => {
    const resultWithZeroQty = {
      merchant: "Test",
      items: [
        {
          description: "Item A",
          quantity: 0,
          unitPriceCents: 1000,
          totalCents: 1000,
        },
      ],
      adjustments: [],
      totalCents: 1000,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(resultWithZeroQty),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items).toHaveLength(0);
  });

  it("derives the unit price from quantity and printed line total when the receipt prints no unit price", async () => {
    const resultMissingUnit = {
      merchant: "Test",
      items: [{ description: "Item A", quantity: 2, totalCents: 2000 }],
      adjustments: [],
      totalCents: 2000,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(resultMissingUnit),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      description: "Item A",
      quantity: 2,
      unitPriceCents: 1000,
      totalCents: 2000,
      splitMode: "per_unit",
    });
  });

  it("keeps the printed line total when quantity × unit price disagrees with it", async () => {
    const picanhaResult = {
      merchant: "Churrascaria",
      items: [
        {
          description: "Picanha",
          quantity: 0.532,
          unitPriceCents: 3990,
          totalCents: 2122,
        },
      ],
      adjustments: [],
      totalCents: 2122,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(picanhaResult),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].description).toBe("Picanha");
    expect(result.items[0].quantity).toBe(0.532);
    expect(result.items[0].totalCents).toBe(2122);

    const qty = parseExpenseQuantity(0.532);
    expect(qty.ok).toBe(true);
    if (!qty.ok) return;

    const lineTotal = computeExpenseLineTotalCents(
      qty.value,
      brandExpenseCents(result.items[0].unitPriceCents),
    );
    expect(lineTotal.ok).toBe(true);
    if (!lineTotal.ok) return;
    expect(lineTotal.value).toBe(2122);
  });

  it("falls back to a single unit at the printed total when no unit price can reproduce it", async () => {
    const resultUnreproducible = {
      merchant: "Test",
      items: [
        {
          description: "Água",
          quantity: 3000,
          unitPriceCents: 1,
          totalCents: 1,
        },
      ],
      adjustments: [],
      totalCents: 1,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(resultUnreproducible),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      description: "Água",
      quantity: 1,
      unitPriceCents: 1,
      totalCents: 1,
      splitMode: "per_unit",
    });
  });

  it("throws when Gemini returns empty response", async () => {
    mockGenerateContent.mockResolvedValue({ text: undefined });

    await expect(
      parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey),
    ).rejects.toThrow("Gemini returned empty response");
  });

  it("throws when Gemini returns invalid JSON", async () => {
    mockGenerateContent.mockResolvedValue({ text: "not json" });

    await expect(
      parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey),
    ).rejects.toThrow();
  });

  it("propagates Gemini API errors", async () => {
    mockGenerateContent.mockRejectedValue(new Error("API quota exceeded"));

    await expect(
      parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey),
    ).rejects.toThrow("API quota exceeded");
  });

  it("reads a receipt without a subtotal, fees or discounts", async () => {
    const noFeeResult = {
      merchant: "Lanchonete",
      items: [
        {
          description: "Hamburguer",
          quantity: 1,
          unitPriceCents: 2500,
          totalCents: 2500,
        },
      ],
      totalCents: 2500,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(noFeeResult),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.printedSubtotalCents).toBe(0);
    expect(result.adjustments).toEqual([]);
  });

  it("handles receipt with null merchant", async () => {
    const nullMerchantResult = {
      merchant: null,
      items: [{ description: "Item", quantity: 1, unitPriceCents: 1000, totalCents: 1000 }],
      adjustments: [],
      totalCents: 1000,
    };
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(nullMerchantResult),
    });

    const result = await parseReceiptImage(fakeBase64, fakeMimeType, fakeApiKey);

    expect(result.merchant).toBeNull();
  });
});
