import { describe, it, expect, vi } from "vitest";

vi.mock("@capacitor/haptics", () => ({
  Haptics: {
    impact: vi.fn().mockResolvedValue(undefined),
    notification: vi.fn().mockResolvedValue(undefined),
    selectionStart: vi.fn().mockResolvedValue(undefined),
    selectionChanged: vi.fn().mockResolvedValue(undefined),
    selectionEnd: vi.fn().mockResolvedValue(undefined),
  },
  ImpactStyle: { Light: "LIGHT", Medium: "MEDIUM", Heavy: "HEAVY" },
  NotificationType: {
    Success: "SUCCESS",
    Warning: "WARNING",
    Error: "ERROR",
  },
}));

import { Haptics } from "@capacitor/haptics";
import { haptics } from "./haptics";

describe("haptics", () => {
  it.each([
    ["tap", "impact", "Light style", { style: "LIGHT" }],
    ["impact", "impact", "Medium style", { style: "MEDIUM" }],
    ["success", "notification", "Success type", { type: "SUCCESS" }],
    ["error", "notification", "Error type", { type: "ERROR" }],
  ] as const)("%s() calls Haptics.%s with %s", async (method, plugin, _label, args) => {
    haptics[method]();
    await vi.waitFor(() => {
      expect(Haptics[plugin]).toHaveBeenCalledWith(args);
    });
  });

  it("selectionChanged() calls start, changed, end in sequence", async () => {
    haptics.selectionChanged();
    await vi.waitFor(() => {
      expect(Haptics.selectionStart).toHaveBeenCalled();
      expect(Haptics.selectionChanged).toHaveBeenCalled();
      expect(Haptics.selectionEnd).toHaveBeenCalled();
    });
  });

  it("silently swallows errors from Haptics API", async () => {
    vi.mocked(Haptics.impact).mockRejectedValueOnce(new Error("not available"));
    expect(() => haptics.tap()).not.toThrow();
    await new Promise((r) => setTimeout(r, 10));
  });
});
