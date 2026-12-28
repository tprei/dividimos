import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import {
  beginRead,
  coalescedRead,
  fenceRead,
  invalidateReadAttempts,
  readAttemptsNow,
  trackedRead,
} from "./read-status";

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

describe("coalescedRead when the app is left and opened again", () => {
  function heldRequests() {
    const answers: (() => void)[] = [];
    const run = vi.fn(() => {
      const { promise, resolve } = Promise.withResolvers<void>();
      answers.push(resolve);
      return promise;
    });
    return { answers, run, refresh: () => coalescedRead(KEY, run) };
  }

  it("sends a refresh asked for after the next request had started", async () => {
    const { answers, run, refresh } = heldRequests();
    const held = refresh();
    const skipped = refresh();
    startNewSession();
    answers[0]();
    await Promise.all([held, skipped]);

    const afterReturn = refresh();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    const lateRefresh = refresh();
    answers[1]();
    await afterReturn;

    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
    answers[2]();
    await lateRefresh;
  });

  it("sends a refresh asked for while the old request is still held", async () => {
    const { answers, run, refresh } = heldRequests();
    const held = refresh();
    const skipped = refresh();
    startNewSession();
    const afterReturn = refresh();
    answers[0]();
    await Promise.all([held, skipped]);

    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    answers[1]();
    await afterReturn;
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
