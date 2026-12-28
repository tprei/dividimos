import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import React from "react";

/**
 * Verify that dynamic imports across the app pass a `loading` option
 * so users see a skeleton fallback while the chunk downloads.
 *
 * Strategy: mock `next/dynamic` to capture the options object, then
 * import each module that calls `dynamic()` and assert the loading
 * function renders a ModalLoadingSkeleton.
 */

let capturedOptions: Array<{ loading?: () => React.ReactNode }> = [];

vi.mock("next/dynamic", () => ({
  default: (_loader: unknown, options?: { loading?: () => React.ReactNode }) => {
    if (options) capturedOptions.push(options);
    // Return a no-op component
    return () => null;
  },
}));

vi.mock("@/shared/ui/miniature", () => ({ Miniature: () => null }));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

describe("Dynamic import loading fallbacks", () => {
  beforeEach(() => {
    capturedOptions = [];
    vi.resetModules();
  });

  it.each([
    ["debt-pay-button", () => import("@/settlements/ui/pay/debt-pay-button")],
    ["dashboard-content", () => import("@/shell/ui/home/dashboard-content")],
    ["group-settlement-view", () => import("@/settlements/ui/balances/group-settlement-view")],
  ])("%s passes loading to every dynamic import", async (_name, load) => {
    await load();
    expect(capturedOptions.length).toBeGreaterThanOrEqual(1);
    for (const opts of capturedOptions) {
      expect(opts.loading).toBeTypeOf("function");
      const { container } = render(React.createElement(opts.loading as React.FC));
      expect(container.querySelector('[data-slot="brand-mark"]')).toBeTruthy();
    }
  });
});
