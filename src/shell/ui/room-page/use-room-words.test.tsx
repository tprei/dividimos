import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { replaceRoomWords, roomWords } from "@/rooms/application/room-words";
import { RequestError } from "@/shared/kernel/request-error";
import { useRoomWords } from "./use-room-words";

vi.mock("@/rooms/application/room-words", () => ({ replaceRoomWords: vi.fn(), roomWords: vi.fn() }));

const ROOM = "77777777-7777-4777-8777-777777777777";
const LINK = "https://dividimos.test/room/1#first";
const NEW_LINK = "https://dividimos.test/room/1#second";
const pudim = { first: "pudim", second: "tenso" };
const ganso = { first: "ganso", second: "drone" };

beforeEach(() => {
  vi.mocked(roomWords).mockReset().mockResolvedValue(pudim);
  vi.mocked(replaceRoomWords).mockReset().mockResolvedValue(ganso);
});

it("asks for words only where this device holds the invite", async () => {
  const { result, rerender } = renderHook(({ url }) => useRoomWords(ROOM, url), {
    initialProps: { url: null as string | null },
  });
  expect(roomWords).not.toHaveBeenCalled();

  rerender({ url: LINK });

  await waitFor(() => expect(result.current.state).toEqual({ status: "ready", words: pudim, swapping: false }));
});

it("goes back to loading when the link is replaced, and shows the words of the new one", async () => {
  const { result, rerender } = renderHook(({ url }) => useRoomWords(ROOM, url), { initialProps: { url: LINK } });
  await waitFor(() => expect(result.current.state.status).toBe("ready"));
  vi.mocked(roomWords).mockResolvedValue(ganso);

  rerender({ url: NEW_LINK });

  expect(result.current.state).toEqual({ status: "loading" });
  await waitFor(() => expect(result.current.state).toMatchObject({ words: ganso }));
});

it("keeps the old words on screen until the new ones are ready", async () => {
  const { result } = renderHook(() => useRoomWords(ROOM, LINK));
  await waitFor(() => expect(result.current.state.status).toBe("ready"));
  const swap = Promise.withResolvers<typeof ganso>();
  vi.mocked(replaceRoomWords).mockReturnValue(swap.promise);

  act(() => result.current.onSwap());
  expect(result.current.state).toEqual({ status: "ready", words: pudim, swapping: true });

  await act(async () => swap.resolve(ganso));
  expect(result.current.state).toEqual({ status: "ready", words: ganso, swapping: false });
});

it("tries again after a failure", async () => {
  vi.mocked(roomWords).mockRejectedValueOnce(new RequestError("network"));
  const { result } = renderHook(() => useRoomWords(ROOM, LINK));
  await waitFor(() => expect(result.current.state.status).toBe("failed"));

  act(() => result.current.onRetry());

  await waitFor(() => expect(result.current.state).toMatchObject({ status: "ready", words: pudim }));
});
