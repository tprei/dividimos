import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useAppStore } from "@/store/app-store";
import { router } from "@/test/next-navigation";
import { usePrefetchRoutes } from "./use-prefetch-routes";

function signIn(id: string): void {
  useAppStore.setState({
    me: {
      id,
      handle: id,
      name: id,
      email: `${id}@example.com`,
      avatarUrl: null,
      isBot: false,
      onboarded: true,
      notificationPreferences: {},
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  signIn("user-alice");
});

describe("usePrefetchRoutes", () => {
  it("prefetches all provided routes", () => {
    renderHook(() => usePrefetchRoutes(["/app/groups/1", "/app/groups/2"]));

    vi.runAllTimers();

    expect(router.prefetch).toHaveBeenCalledTimes(2);
    expect(router.prefetch).toHaveBeenCalledWith("/app/groups/1");
    expect(router.prefetch).toHaveBeenCalledWith("/app/groups/2");
  });

  it("does not prefetch the same route twice", () => {
    const { rerender } = renderHook(({ routes }) => usePrefetchRoutes(routes), {
      initialProps: { routes: ["/app/groups/1"] },
    });

    vi.runAllTimers();
    expect(router.prefetch).toHaveBeenCalledTimes(1);

    router.prefetch.mockClear();
    rerender({ routes: ["/app/groups/1", "/app/groups/2"] });

    vi.runAllTimers();
    expect(router.prefetch).toHaveBeenCalledTimes(1);
    expect(router.prefetch).toHaveBeenCalledWith("/app/groups/2");
  });

  it("does nothing with an empty array", () => {
    renderHook(() => usePrefetchRoutes([]));

    vi.runAllTimers();
    expect(router.prefetch).not.toHaveBeenCalled();
  });

  it("staggers prefetch calls with 100ms intervals", () => {
    renderHook(() => usePrefetchRoutes(["/a", "/b", "/c"]));

    vi.advanceTimersByTime(0);
    expect(router.prefetch).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    expect(router.prefetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(100);
    expect(router.prefetch).toHaveBeenCalledTimes(3);
  });

  it("cleans up timers on unmount", () => {
    const { unmount } = renderHook(() => usePrefetchRoutes(["/a", "/b", "/c"]));

    vi.advanceTimersByTime(0);
    expect(router.prefetch).toHaveBeenCalledTimes(1);

    unmount();
    vi.runAllTimers();
    // Only the first call that already fired should remain
    expect(router.prefetch).toHaveBeenCalledTimes(1);
  });

  it("retries a route whose prefetch failed", () => {
    router.prefetch.mockReturnValueOnce(Promise.reject(new Error("offline")));

    const { rerender } = renderHook(({ routes }) => usePrefetchRoutes(routes), {
      initialProps: { routes: ["/app/groups/1"] },
    });

    vi.runAllTimers();
    expect(router.prefetch).toHaveBeenCalledTimes(1);

    // Let the rejection settle so the mark is dropped.
    return Promise.resolve().then(() => {
      router.prefetch.mockClear();
      rerender({ routes: ["/app/groups/1"] });
      vi.runAllTimers();
      expect(router.prefetch).toHaveBeenCalledWith("/app/groups/1");
    });
  });

  it("starts with a clean cache after an account switch", () => {
    const { rerender } = renderHook(({ routes }) => usePrefetchRoutes(routes), {
      initialProps: { routes: ["/app/groups/1"] },
    });

    vi.runAllTimers();
    expect(router.prefetch).toHaveBeenCalledTimes(1);

    router.prefetch.mockClear();
    signIn("user-bruno");
    rerender({ routes: ["/app/groups/1"] });
    vi.runAllTimers();

    expect(router.prefetch).toHaveBeenCalledWith("/app/groups/1");
  });
});
