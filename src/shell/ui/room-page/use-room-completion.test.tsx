import { renderHook } from "@testing-library/react";
import { claimRoomGuest } from "@/rooms/application/claim-room-guest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadRoomCompletion } from "@/rooms/application/load-room-completion";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";
import { useRoomCompletion } from "./use-room-completion";
import type { RoomEntry } from "./use-room-entry";
import { roomBill } from "@/test/room-domain-fixtures";
vi.mock("@/rooms/application/load-room-completion", () => ({ loadRoomCompletion: vi.fn() }));
vi.mock("@/rooms/application/claim-room-guest", () => ({ claimRoomGuest: vi.fn() }));
vi.mock("next/navigation", () => import("@/test/next-navigation"));

const FINISHED = {
  setPageError: vi.fn(),
  view: { room: { status: "finalized", revision: 3 } } as RoomView,
} as unknown as RoomEntry;

beforeEach(() => {
  vi.mocked(loadRoomCompletion).mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
});

afterEach(() => vi.unstubAllGlobals());

function claimable(count: number, changedAtSeq: number): RoomCompletion {
  return {
    roomId: "room-1",
    bill: roomBill({
      title: "Bar",
      occurredOn: "2026-12-20",
      participants: [],
      shares: [],
      payers: [],
      totalCents: 0,
    }),
    seats: [],
    selfParticipantIndex: 0,
    action: { kind: "claim_guest" },
    guestBills: { count, changedAtSeq },
  };
}

it("keeps the button pending while it reads the bills again after they changed, and claims nothing more", async () => {
  const reload = Promise.withResolvers<RoomCompletion>();
  vi.mocked(loadRoomCompletion).mockResolvedValueOnce(claimable(1, 41)).mockReturnValueOnce(reload.promise);
  vi.mocked(claimRoomGuest).mockRejectedValue(new RequestError("refund_changed"));
  const setPageError = vi.fn();
  const { result } = renderHook(() => useRoomCompletion("room-1", { ...FINISHED, setPageError }));
  await vi.waitFor(() => expect(result.current.completion).not.toBeNull());

  const claiming = result.current.runAction();

  await vi.waitFor(() => expect(loadRoomCompletion).toHaveBeenCalledTimes(2));
  expect(result.current.actionPending).toBe(true);

  reload.resolve(claimable(2, 57));
  await claiming;

  await vi.waitFor(() => expect(result.current.actionPending).toBe(false));
  expect(result.current.completion?.guestBills).toEqual({ count: 2, changedAtSeq: 57 });
  expect(setPageError).toHaveBeenLastCalledWith("As contas mudaram agora. Confira de novo.");
  expect(claimRoomGuest).toHaveBeenCalledExactlyOnceWith("room-1", 41);
});

// A room change draws the screen right away, so it can land between two updates of the same failure.
it.each([0, 1, 2, 3, 4])(
  "shows a failed read with its retry ready when the room changes %i steps later",
  async (steps) => {
    const failed = Promise.withResolvers<RoomCompletion>();
    vi.mocked(loadRoomCompletion).mockReturnValue(failed.promise);
    const drawn: { failed: boolean; pending: boolean }[] = [];
    renderHook(() => {
      useRoomStore((state) => state.epoch);
      const { error, pending } = useRoomCompletion("room-1", FINISHED);
      drawn.push({ failed: error !== null, pending });
    });

    failed.reject(new RequestError("network"));
    for (let step = 0; step < steps; step += 1) await Promise.resolve();
    useRoomStore.getState().reset();

    await vi.waitFor(() => expect(drawn).toContainEqual({ failed: true, pending: false }));
    expect(drawn).not.toContainEqual({ failed: true, pending: true });
  },
);
