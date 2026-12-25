import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import toast from "react-hot-toast";
import { RequestError } from "@/shared/kernel/request-error";
import { AutosaveTargetContext, useAutosave } from "./use-autosave";

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));

const write = vi.fn<(value: string) => Promise<void>>();

function leavingIsBlocked(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  write.mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

describe("useAutosave", () => {
  it("shows Salvando until the write lands, then Salvo for a moment", async () => {
    const landing = Promise.withResolvers<void>();
    write.mockReturnValueOnce(landing.promise);
    const { result } = renderHook(() => useAutosave(write));

    act(() => result.current.save("name", "Ana"));
    expect(result.current.stateOf("name")).toEqual({ status: "saving" });
    expect(leavingIsBlocked()).toBe(true);

    await act(async () => landing.resolve());
    expect(result.current.stateOf("name")).toEqual({ status: "saved" });
    expect(leavingIsBlocked()).toBe(false);

    act(() => vi.advanceTimersByTime(2_000));
    expect(result.current.stateOf("name")).toEqual({ status: "idle" });
  });

  it("writes one at a time and skips values replaced while waiting", async () => {
    const first = Promise.withResolvers<void>();
    write.mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useAutosave(write));

    act(() => {
      result.current.save("name", "A");
      result.current.save("name", "An");
      result.current.save("name", "Ana");
    });
    expect(write.mock.calls).toEqual([["A"]]);

    await act(async () => first.resolve());
    expect(write.mock.calls).toEqual([["A"], ["Ana"]]);
    expect(result.current.stateOf("name")).toEqual({ status: "saved" });
  });

  it("sends a reopened screen's value after the closed one's, never a value it replaced", async () => {
    const first = Promise.withResolvers<void>();
    write.mockReturnValueOnce(first.promise);
    const closed = renderHook(() => useAutosave(write));
    act(() => {
      closed.result.current.save("name", "Praia");
      closed.result.current.save("name", "Praia do Rosa");
    });
    closed.unmount();

    const reopened = renderHook(() => useAutosave(write));
    act(() => reopened.result.current.save("name", "Paraty"));
    expect(write.mock.calls).toEqual([["Praia"]]);
    expect(reopened.result.current.stateOf("name")).toEqual({ status: "saving" });

    await act(async () => first.resolve());
    expect(write.mock.calls).toEqual([["Praia"], ["Paraty"]]);
    expect(reopened.result.current.stateOf("name")).toEqual({ status: "saved" });
  });

  it("still sends what a reopened screen saves when the closed one's write fails, and says nothing of it", async () => {
    const first = Promise.withResolvers<void>();
    write.mockReturnValueOnce(first.promise);
    const closed = renderHook(() => useAutosave(write));
    act(() => closed.result.current.save("name", "Praia"));
    closed.unmount();
    const reopened = renderHook(() => useAutosave(write));
    act(() => reopened.result.current.save("name", "Paraty"));
    expect(write.mock.calls).toEqual([["Praia"]]);

    await act(async () => first.reject(new RequestError("network")));
    expect(toast.error).not.toHaveBeenCalled();
    expect(write.mock.calls).toEqual([["Praia"], ["Paraty"]]);
    expect(reopened.result.current.stateOf("name")).toEqual({ status: "saved" });
  });

  it("does not hold back a save that belongs to something else", async () => {
    const stuck = Promise.withResolvers<void>();
    write.mockReturnValueOnce(stuck.promise);
    const group = renderHook(() => useAutosave(write), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AutosaveTargetContext.Provider value="group-1">{children}</AutosaveTargetContext.Provider>
      ),
    });
    act(() => group.result.current.save("name", "Praia"));
    group.unmount();

    const profile = renderHook(() => useAutosave(write));
    act(() => profile.result.current.save("name", "Ana"));
    expect(write.mock.calls).toEqual([["Praia"], ["Ana"]]);
    await act(async () => stuck.resolve());
  });

  it("keeps the failed value for another try", async () => {
    write.mockRejectedValueOnce(new RequestError("network"));
    const { result } = renderHook(() => useAutosave(write));

    await act(async () => result.current.save("name", "Ana"));
    expect(result.current.stateOf("name")).toMatchObject({ status: "failed" });
    expect(leavingIsBlocked()).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();

    await act(async () => result.current.retry("name"));
    expect(write.mock.calls).toEqual([["Ana"], ["Ana"]]);
    expect(result.current.stateOf("name")).toEqual({ status: "saved" });
  });

  it("says that a write failed after its field left the screen", async () => {
    const landing = Promise.withResolvers<void>();
    write.mockReturnValueOnce(landing.promise);
    const { result, unmount } = renderHook(() => useAutosave(write));
    act(() => result.current.save("name", "Ana"));
    unmount();

    await act(async () => landing.reject(new RequestError("network")));
    expect(toast.error).toHaveBeenCalledOnce();
  });
});
