import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { roomNumber } from "@/rooms/application/room-number";
import { RequestError } from "@/shared/kernel/request-error";
import { useRoomNumber } from "./use-room-number";

vi.mock("@/rooms/application/room-number", () => ({ roomNumber: vi.fn() }));

const ROOM = "77777777-7777-4777-8777-777777777777";
const LINK = "https://dividimos.test/room/1#first";
const NEW_LINK = "https://dividimos.test/room/1#second";
const FIVE_MINUTES = 5 * 60_000;

function inFiveMinutes(digits: string) {
  return { digits, expiresAt: Date.now() + FIVE_MINUTES };
}

function shown(initialProps: { url: string | null; open: boolean }) {
  return renderHook(({ url, open }) => useRoomNumber(ROOM, url, open), { initialProps });
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(roomNumber)
    .mockReset()
    .mockImplementation(async () => inFiveMinutes("4827"));
});
afterEach(() => vi.useRealTimers());

it("makes a number only once the invite is on screen", async () => {
  const { result, rerender } = shown({ url: LINK, open: false });
  await pass(0);
  expect(roomNumber).not.toHaveBeenCalled();

  rerender({ url: LINK, open: true });
  expect(result.current.state).toEqual({ status: "loading" });
  await pass(0);

  expect(result.current.state).toEqual({ status: "ready", digits: "4827" });
});

it("makes none where this device does not hold the invite", async () => {
  shown({ url: null, open: true });
  await pass(0);

  expect(roomNumber).not.toHaveBeenCalled();
});

it("stops showing a number when its time is up, and makes another only when asked", async () => {
  const { result } = shown({ url: LINK, open: true });
  await pass(0);
  await pass(FIVE_MINUTES - 1);
  expect(result.current.state).toEqual({ status: "ready", digits: "4827" });

  await pass(1);
  expect(result.current.state).toEqual({ status: "expired" });
  expect(roomNumber).toHaveBeenCalledTimes(1);

  vi.mocked(roomNumber).mockImplementation(async () => inFiveMinutes("1093"));
  act(() => result.current.onRenew());
  await pass(0);
  expect(result.current.state).toEqual({ status: "ready", digits: "1093" });
});

it("goes back to loading for a new link", async () => {
  const { result, rerender } = shown({ url: LINK, open: true });
  await pass(0);
  vi.mocked(roomNumber).mockImplementation(async () => inFiveMinutes("1093"));

  rerender({ url: NEW_LINK, open: true });
  await pass(0);

  expect(result.current.state).toEqual({ status: "ready", digits: "1093" });
});

it("tries again after a failure", async () => {
  vi.mocked(roomNumber).mockRejectedValueOnce(new RequestError("room_number_taken"));
  const { result } = shown({ url: LINK, open: true });
  await pass(0);
  expect(result.current.state).toMatchObject({ status: "failed" });

  act(() => result.current.onRenew());
  await pass(0);

  expect(result.current.state).toEqual({ status: "ready", digits: "4827" });
});
