import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePixCopy } from "./use-pix-copy";

vi.mock("@/shared/device/clipboard", () => ({ copyText: () => Promise.resolve(true) }));

function openWith(code: string | null, cents: number) {
  return renderHook((shown: { code: string | null; cents: number }) => usePixCopy(undefined, shown), {
    initialProps: { code, cents },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("usePixCopy", () => {
  it("counts the pause from the last copy, not from one before it", async () => {
    const { result, rerender } = openWith("pix-100", 10000);
    await act(() => result.current.copyCode("pix-100", 10000));
    act(() => {
      vi.advanceTimersByTime(550);
    });

    act(() => result.current.resetCopy());
    rerender({ code: "pix-50", cents: 5000 });
    await act(() => result.current.copyCode("pix-50", 5000));

    act(() => {
      vi.advanceTimersByTime(599);
    });
    expect(result.current.copy).toBe("just-copied");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.copy).toBe("copied");
  });

  it("drops the copy as soon as the amount changes, before the new code is known", async () => {
    const { result, rerender } = openWith("pix-100", 10000);
    await act(() => result.current.copyCode("pix-100", 10000));
    act(() => {
      vi.advanceTimersByTime(600);
    });

    rerender({ code: null, cents: 10000 });
    expect(result.current.copy).toBe("copied");
    rerender({ code: null, cents: 4000 });
    expect(result.current.copy).toBe("idle");
  });

  it("drops the copy when the same amount goes to another key", async () => {
    const { result, rerender } = openWith("pix-old-key", 10000);
    await act(() => result.current.copyCode("pix-old-key", 10000));

    rerender({ code: "pix-new-key", cents: 10000 });
    expect(result.current.copy).toBe("idle");
  });
});
