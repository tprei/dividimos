import { describe, it, expect, vi, beforeEach } from "vitest";
import { suggestSplitModes, type SplitModeSuggestionInput } from "./suggest-claim-modes";

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mocks.generateContent };
  },
}));

const ITEMS: SplitModeSuggestionInput[] = [
  { description: "Cerveja", quantityMilliunits: 2000, icon: "beer" },
  { description: "Porção de fritas", quantityMilliunits: 1000, icon: null },
];

describe("suggestSplitModes", () => {
  beforeEach(() => {
    mocks.generateContent.mockReset();
  });

  it("returns the decoded modes in item order", async () => {
    mocks.generateContent.mockResolvedValue({ text: JSON.stringify(["per_unit", "shared"]) });

    await expect(suggestSplitModes(ITEMS, "test-key")).resolves.toEqual(["per_unit", "shared"]);
  });

  it("sends the items with deterministic output and a 2500 ms timeout", async () => {
    mocks.generateContent.mockResolvedValue({ text: JSON.stringify(["per_unit", "shared"]) });

    await suggestSplitModes(ITEMS, "test-key");

    expect(mocks.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.5-flash-lite",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: '[{"description":"Cerveja","quantityMilliunits":2000,"icon":"beer"},{"description":"Porção de fritas","quantityMilliunits":1000,"icon":null}]',
              },
            ],
          },
        ],
        config: expect.objectContaining({
          temperature: 0,
          httpOptions: { timeout: 2500 },
        }),
      }),
    );
  });

  it("rejects when the model returns fewer modes than items", async () => {
    mocks.generateContent.mockResolvedValue({ text: JSON.stringify(["shared"]) });

    await expect(suggestSplitModes(ITEMS, "test-key")).rejects.toThrow(
      "Gemini returned 1 split modes for 2 items",
    );
  });

  it("rejects a mode outside the two supported values", async () => {
    mocks.generateContent.mockResolvedValue({ text: JSON.stringify(["per_unit", "cheap"]) });

    await expect(suggestSplitModes(ITEMS, "test-key")).rejects.toThrow();
  });

  it("rejects an empty model response", async () => {
    mocks.generateContent.mockResolvedValue({ text: "" });

    await expect(suggestSplitModes(ITEMS, "test-key")).rejects.toThrow(
      "Gemini returned empty response",
    );
  });
});
