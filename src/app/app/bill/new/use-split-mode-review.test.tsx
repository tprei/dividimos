import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReceiptItem } from "@/lib/receipt-ocr";
import type { AssignmentItemSplitMode } from "@/types/assignment-room";
import { useSplitModeReview } from "./use-split-mode-review";

const mocks = vi.hoisted(() => ({ requestSplitModes: vi.fn() }));
vi.mock("@/lib/suggest-split-modes", () => ({ requestSplitModes: mocks.requestSplitModes }));

const items: ReceiptItem[] = [
  { description: "Cerveja", quantity: 2_000, unitPriceCents: 1_200, totalCents: 2_400 },
  { description: "Picanha", quantity: 1_000, unitPriceCents: 4_500, totalCents: 4_500 },
];

const threeItems: ReceiptItem[] = [
  ...items,
  { description: "Batata", quantity: 1_000, unitPriceCents: 1_000, totalCents: 1_000 },
];

describe("useSplitModeReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fills every line with the suggested mode once it lands", async () => {
    mocks.requestSplitModes.mockResolvedValue(["per_unit", "shared"]);
    const { result } = renderHook(() => useSplitModeReview(items));

    await waitFor(() => expect(result.current.phase).toBe("landed"));

    expect(result.current.modes).toEqual(["per_unit", "shared"]);
    expect(mocks.requestSplitModes).toHaveBeenCalledWith(items, expect.any(AbortSignal));
  });

  it("keeps a line the host set by hand when the suggestion lands later", async () => {
    const suggestion = Promise.withResolvers<AssignmentItemSplitMode[]>();
    mocks.requestSplitModes.mockReturnValueOnce(suggestion.promise);
    const { result } = renderHook(() => useSplitModeReview(items));

    act(() => {
      result.current.onModeChange(0, "shared");
    });
    await act(async () => {
      suggestion.resolve(["per_unit", "per_unit"]);
    });

    await waitFor(() => expect(result.current.phase).toBe("landed"));
    expect(result.current.modes).toEqual(["shared", "per_unit"]);
  });

  it("overwrites nothing when every line was set by hand before the suggestion lands", async () => {
    const suggestion = Promise.withResolvers<AssignmentItemSplitMode[]>();
    mocks.requestSplitModes.mockReturnValueOnce(suggestion.promise);
    const { result } = renderHook(() => useSplitModeReview(items));

    act(() => {
      result.current.onModeChange(0, "shared");
      result.current.onModeChange(1, "shared");
    });
    await act(async () => {
      suggestion.resolve(["per_unit", "per_unit"]);
    });

    await waitFor(() => expect(result.current.phase).toBe("landed"));
    expect(result.current.modes).toEqual(["shared", "shared"]);
  });

  it("leaves every line unset and reports failure when the request is rejected", async () => {
    mocks.requestSplitModes.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useSplitModeReview(items));

    await waitFor(() => expect(result.current.phase).toBe("failed"));

    expect(result.current.modes).toEqual([null, null]);
  });

  it("ignores the aborted first request under StrictMode", async () => {
    const first = Promise.withResolvers<AssignmentItemSplitMode[]>();
    const second = Promise.withResolvers<AssignmentItemSplitMode[]>();
    mocks.requestSplitModes
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useSplitModeReview(items), { wrapper: StrictMode });

    await act(async () => {
      first.reject(new Error("aborted"));
    });
    expect(result.current.phase).toBe("waiting");

    await act(async () => {
      second.resolve(["shared", "per_unit"]);
    });

    await waitFor(() => expect(result.current.phase).toBe("landed"));
    expect(result.current.modes).toEqual(["shared", "per_unit"]);
  });

  it("collapses the landed status four seconds after the suggestion lands", async () => {
    vi.useFakeTimers();
    mocks.requestSplitModes.mockResolvedValue(["per_unit", "shared"]);
    const { result } = renderHook(() => useSplitModeReview(items));

    await act(async () => undefined);
    expect(result.current.phase).toBe("landed");
    expect(result.current.landedStatusCollapsed).toBe(false);

    act(() => {
      vi.advanceTimersByTime(3_999);
    });
    expect(result.current.landedStatusCollapsed).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.landedStatusCollapsed).toBe(true);
  });

  it("maps a suggestion to the lines that survive a removal that happened before it landed", async () => {
    const suggestion = Promise.withResolvers<AssignmentItemSplitMode[]>();
    mocks.requestSplitModes.mockReturnValueOnce(suggestion.promise);
    const { result } = renderHook(() => useSplitModeReview(threeItems));

    act(() => {
      result.current.onRemoveLine(0);
    });
    await act(async () => {
      suggestion.resolve(["per_unit", "shared", "per_unit"]);
    });

    await waitFor(() => expect(result.current.phase).toBe("landed"));
    expect(result.current.modes).toEqual(["shared", "per_unit"]);
  });

  it("sends no request for a receipt without items", () => {
    const { result } = renderHook(() => useSplitModeReview([]));

    expect(mocks.requestSplitModes).not.toHaveBeenCalled();
    expect(result.current.modes).toEqual([]);
  });

  it("aborts the pending request when the review unmounts", () => {
    mocks.requestSplitModes.mockReturnValueOnce(new Promise(() => undefined));
    const { unmount } = renderHook(() => useSplitModeReview(items));
    const signal = mocks.requestSplitModes.mock.calls[0]?.[1];

    unmount();

    expect(signal?.aborted).toBe(true);
  });
});
