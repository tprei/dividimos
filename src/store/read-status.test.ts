import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { RequestError } from "@/shared/kernel/request-error";
import { beginRead, fenceRead, invalidateReadAttempts, readAttemptsNow, trackedRead } from "./read-status";

vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => 1,
}));

const KEY = "group:a";

beforeEach(() => {
  invalidateReadAttempts();
  useAppStore.getState().reset();
});

describe("fenceRead", () => {
  it("keeps a response held across the fence from publishing", async () => {
    const response = Promise.withResolvers<number>();
    const publish = vi.fn();
    const read = trackedRead(KEY, beginRead(KEY), () => response.promise, publish);
    fenceRead(KEY);
    response.resolve(1);
    await expect(read).resolves.toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it("lets a read begun after the fence publish", async () => {
    beginRead(KEY);
    fenceRead(KEY);
    const publish = vi.fn();
    await expect(trackedRead(KEY, beginRead(KEY), async () => 2, publish)).resolves.toBe(2);
    expect(publish).toHaveBeenCalledWith(2);
  });

  it("is a no-op for a key with no read in flight", () => {
    fenceRead("group:never");
    expect(readAttemptsNow().has("group:never")).toBe(false);
  });
});

describe("trackedRead failures", () => {
  it("records a live network failure for the screen to show", async () => {
    const failure = new RequestError("network");

    await expect(trackedRead(KEY, beginRead(KEY), async () => Promise.reject(failure), vi.fn())).rejects.toBe(failure);
    expect(useAppStore.getState().reads[KEY]).toEqual({ status: "error", code: "network" });
  });

  it("records nothing for a read the page abandoned", async () => {
    const failure = new RequestError("network", { abandoned: true });

    await expect(trackedRead(KEY, beginRead(KEY), async () => Promise.reject(failure), vi.fn())).rejects.toBe(failure);
    expect(useAppStore.getState().reads[KEY]).toEqual({ status: "loading" });
  });
});
