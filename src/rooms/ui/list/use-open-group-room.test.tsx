import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { router } from "@/test/next-navigation";
import { useOpenGroupRoom } from "./use-open-group-room";

const enterRoomMock = vi.hoisted(() => vi.fn());

vi.mock("@/rooms/application/enter-group-room", () => ({
  enterGroupRoom: enterRoomMock,
}));

async function openAsUser1(room: { id: string; groupId: string | null; hostId: string }) {
  const { result } = renderHook(() => useOpenGroupRoom("user-1"));

  await act(async () => {
    await result.current.openRoom({ id: room.id, groupId: room.groupId, host: { id: room.hostId } });
  });
}

describe("useOpenGroupRoom", () => {
  it("enters a non-host room with the room's own groupId then routes to it", async () => {
    enterRoomMock.mockResolvedValue(undefined);

    await openAsUser1({ id: "room-1", groupId: "group-9", hostId: "user-2" });

    expect(enterRoomMock).toHaveBeenCalledWith({ groupId: "group-9", roomId: "room-1" });
    expect(router.push).toHaveBeenCalledWith("/room/room-1");
  });

  it("routes a host straight to the room without entering", async () => {
    await openAsUser1({ id: "room-1", groupId: "group-9", hostId: "user-1" });

    expect(enterRoomMock).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith("/room/room-1");
  });

  it("routes a group-less room straight to the room without entering", async () => {
    await openAsUser1({ id: "room-1", groupId: null, hostId: "user-2" });

    expect(enterRoomMock).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith("/room/room-1");
  });
});
