import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadRoomCompletion } from "@/rooms/application/load-room-completion";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";
import { useRoomCompletion } from "./use-room-completion";
import type { RoomEntry } from "./use-room-entry";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/rooms/application/load-room-completion", () => ({ loadRoomCompletion: vi.fn() }));

const FINISHED = {
  setPageError: vi.fn(),
  view: { room: { status: "finalized", revision: 3 } } as RoomView,
} as unknown as RoomEntry;

beforeEach(() => {
  vi.mocked(loadRoomCompletion).mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
});

afterEach(() => vi.unstubAllGlobals());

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
