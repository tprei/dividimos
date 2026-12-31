import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import { findPersonByHandle } from "@/groups/application/find-person";
import { useHandleLookup } from "./use-handle-lookup";

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));

const lookup = vi.mocked(findPersonByHandle);

function profile(handle: string): UserProfileWithKey {
  return {
    id: `user-${handle}`,
    handle,
    name: handle[0].toUpperCase() + handle.slice(1),
    avatarUrl: null,
    isBot: false,
    key: {
      generation: 1,
      identityPublicKey: `\\x${handle.length}a`,
      encryptionPublicKey: `\\x${handle.length}b`,
      endorsement: null,
    },
  };
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

async function flush() {
  await act(async () => {});
}

beforeEach(() => {
  vi.useFakeTimers();
  lookup.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useHandleLookup", () => {
  it("stays idle and never calls the lookup for a null handle", () => {
    const { result } = renderHook(() => useHandleLookup(null));

    advance(1000);

    expect(lookup).not.toHaveBeenCalled();
    expect(result.current.lookup).toEqual({ status: "idle" });
  });

  it("reports loading during the debounce and fires exactly one request after 500ms", async () => {
    const pending = Promise.withResolvers<UserProfileWithKey | null>();
    lookup.mockReturnValue(pending.promise);
    const { result } = renderHook(() => useHandleLookup("alice"));

    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    advance(499);
    expect(lookup).not.toHaveBeenCalled();

    advance(1);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("alice", expect.any(AbortSignal));

    advance(500);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    pending.resolve(profile("alice"));
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "alice",
      profile: profile("alice"),
    });
  });

  it("clears the pending timer when the handle changes", () => {
    lookup.mockResolvedValue(profile("bob"));
    const { rerender } = renderHook(({ handle }) => useHandleLookup(handle), {
      initialProps: { handle: "alice" as string | null },
    });

    advance(100);
    rerender({ handle: "bob" });
    advance(500);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("bob", expect.any(AbortSignal));
  });

  it("never surfaces a late reply for a superseded handle", async () => {
    const aliceLookup = Promise.withResolvers<UserProfileWithKey | null>();
    lookup.mockReturnValueOnce(aliceLookup.promise);
    lookup.mockResolvedValueOnce(profile("bob"));
    const { result, rerender } = renderHook(({ handle }) => useHandleLookup(handle), {
      initialProps: { handle: "alice" as string | null },
    });

    advance(500);
    expect(lookup).toHaveBeenCalledTimes(1);

    rerender({ handle: "bob" });
    advance(500);
    expect(lookup).toHaveBeenCalledTimes(2);
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "bob",
      profile: profile("bob"),
    });

    await act(async () => {
      aliceLookup.resolve(profile("alice"));
    });
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "bob",
      profile: profile("bob"),
    });
  });

  it("cancels the pending request on unmount", () => {
    lookup.mockResolvedValue(profile("alice"));
    const { unmount } = renderHook(() => useHandleLookup("alice"));

    unmount();
    act(() => {
      vi.runAllTimers();
    });

    expect(lookup).not.toHaveBeenCalled();
  });

  it("reports failed on a thrown error and finds the profile on retry", async () => {
    lookup.mockRejectedValueOnce(new Error("offline"));
    lookup.mockResolvedValueOnce(profile("alice"));
    const { result } = renderHook(() => useHandleLookup("alice"));

    advance(500);
    await flush();
    expect(result.current.lookup).toEqual({ status: "failed", handle: "alice" });

    act(() => {
      result.current.retry();
    });
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    advance(500);
    expect(lookup).toHaveBeenCalledTimes(2);
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "alice",
      profile: profile("alice"),
    });
  });

  it("reports not_found when the lookup returns null", async () => {
    lookup.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useHandleLookup("ninguem"));

    advance(500);
    await flush();

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result.current.lookup).toEqual({ status: "not_found", handle: "ninguem" });
  });

  it("holds loading across A→B→A until the fresh lookup settles", async () => {
    lookup.mockResolvedValueOnce(profile("alice"));
    const second = Promise.withResolvers<UserProfileWithKey | null>();
    lookup.mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ handle }) => useHandleLookup(handle), {
      initialProps: { handle: "alice" as string | null },
    });

    advance(500);
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "alice",
      profile: profile("alice"),
    });

    rerender({ handle: "bob" });
    expect(result.current.lookup).toEqual({ status: "loading", handle: "bob" });

    rerender({ handle: "alice" });
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    advance(500);
    expect(lookup).toHaveBeenCalledTimes(2);
    await flush();
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    second.resolve(profile("alice"));
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "alice",
      profile: profile("alice"),
    });
  });

  it("holds loading across A→null→A until the fresh lookup settles", async () => {
    lookup.mockResolvedValueOnce(profile("alice"));
    const second = Promise.withResolvers<UserProfileWithKey | null>();
    lookup.mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ handle }) => useHandleLookup(handle), {
      initialProps: { handle: "alice" as string | null },
    });

    advance(500);
    await flush();
    expect(result.current.lookup).toEqual({
      status: "found",
      handle: "alice",
      profile: profile("alice"),
    });

    rerender({ handle: null });
    expect(result.current.lookup).toEqual({ status: "idle" });

    rerender({ handle: "alice" });
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    advance(500);
    expect(lookup).toHaveBeenCalledTimes(2);
    await flush();
    expect(result.current.lookup).toEqual({ status: "loading", handle: "alice" });

    second.resolve(null);
    await flush();
    expect(result.current.lookup).toEqual({ status: "not_found", handle: "alice" });
  });
});
