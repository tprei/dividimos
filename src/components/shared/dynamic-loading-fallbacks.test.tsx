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

vi.mock("@/components/shared/miniature", () => ({ Miniature: () => null }));
vi.mock("@/hooks/use-haptics", () => ({
  haptics: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

describe("Dynamic import loading fallbacks", () => {
  beforeEach(() => {
    capturedOptions = [];
  });

  it("conversation-pay-button passes loading to the PixQrModal dynamic import", async () => {
    await import("@/components/chat/conversation-pay-button");
    expect(capturedOptions.length).toBeGreaterThanOrEqual(1);
    for (const opts of capturedOptions) {
      expect(opts.loading).toBeTypeOf("function");
      const { container } = render(React.createElement(opts.loading as React.FC));
      expect(container.querySelector('[data-slot="brand-mark"]')).toBeTruthy();
    }
  });

  it("dashboard-content passes loading to PixQrModal dynamic import", async () => {
    capturedOptions = [];
    await import("@/components/dashboard/dashboard-content");
    expect(capturedOptions.length).toBeGreaterThanOrEqual(1);
    const opts = capturedOptions[0];
    expect(opts.loading).toBeTypeOf("function");
    const { container } = render(React.createElement(opts.loading as React.FC));
    expect(container.querySelector('[data-slot="brand-mark"]')).toBeTruthy();
  });

  it("group-settlement-view passes loading to PixQrModal dynamic import", async () => {
    capturedOptions = [];
    await import("@/components/group/group-settlement-view");
    expect(capturedOptions.length).toBeGreaterThanOrEqual(1);
    const opts = capturedOptions[0];
    expect(opts.loading).toBeTypeOf("function");
    const { container } = render(React.createElement(opts.loading as React.FC));
    expect(container.querySelector('[data-slot="brand-mark"]')).toBeTruthy();
  });

});
