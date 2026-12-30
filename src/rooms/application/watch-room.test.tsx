import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";

class FakeChannel {
  readonly handlers = new Map<string, (message: { payload: unknown }) => void>();
  statusHandler: ((status: string) => void) | null = null;

  on(_type: string, filter: { event: string }, handler: (message: { payload: unknown }) => void) {
    this.handlers.set(filter.event, handler);
    return this;
  }

  subscribe(handler: (status: string) => void) {
    this.statusHandler = handler;
    return this;
  }

  emit(event: string, payload: unknown) {
    this.handlers.get(event)?.({ payload });
  }

  status(status: string) {
    this.statusHandler?.(status);
  }
}

const mocks = vi.hoisted(() => ({
  memberToken: null as string | null,
  topic: null as string | null,
  refresh: vi.fn(),
  refreshMember: vi.fn(),
  clearAccess: vi.fn(),
  channels: [] as FakeChannel[],
  removeChannel: vi.fn(async () => "ok"),
  resumeEdits: vi.fn(),
}));

vi.mock("./save-item-edits", () => ({ resumeRoomEdits: mocks.resumeEdits }));

vi.mock("@/rooms/application/load-room", () => ({
  loadRoomAsMember: mocks.refreshMember,
  loadRoom: mocks.refresh,
  clearRoomAccess: mocks.clearAccess,
  getRoomTopic: () => mocks.topic,
}));
vi.mock("@/rooms/infrastructure/room-credentials", () => ({
  getRoomMemberToken: () => mocks.memberToken,
}));
vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({
    channel: () => {
      const channel = new FakeChannel();
      mocks.channels.push(channel);
      return channel;
    },
    removeChannel: mocks.removeChannel,
    realtime: { isDisconnecting: () => false },
  }),
  rpc: vi.fn(),
}));

import { startRoomRealtime, stopAllRoomRealtime } from "./watch-room";
import { useRoomStore } from "@/rooms/application/room-store";

const ROOM_ID = "00000000-0000-4000-8000-000000000001";

function view(revision: number): RoomView {
  return {
    role: "participant",
    room: {
      id: ROOM_ID,
      revision,
      status: "open",
      title: "Almoço",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
      totalCents: 100,
      selfParticipantId: "participant-1",
      items: [],
      participants: [],
      claims: [],
      topic: mocks.topic,
    },
  };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function successfulRefresh(revision: number) {
  return async () => {
    useRoomStore.getState().install(view(revision));
    return view(revision);
  };
}

describe("assignment room realtime sync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.memberToken = null;
    mocks.topic = null;
    mocks.refresh.mockReset();
    mocks.refreshMember.mockReset();
    mocks.clearAccess.mockReset();
    mocks.channels.length = 0;
    mocks.removeChannel.mockReset();
    mocks.resumeEdits.mockReset();
    useRoomStore.getState().reset();
  });

  it("hydrates a guest capability once before subscribing", async () => {
    mocks.memberToken = `armm1_${"A".repeat(43)}`;
    mocks.topic = `assignment:${ROOM_ID}:${"B".repeat(43)}`;
    mocks.refreshMember.mockImplementation(successfulRefresh(2));
    mocks.refresh.mockImplementation(successfulRefresh(2));

    const stop = startRoomRealtime(ROOM_ID);
    await settle();

    expect(mocks.refreshMember).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.channels).toHaveLength(1);
    mocks.channels[0].status("SUBSCRIBED");
    await settle();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(true);
    stop();
  });

  it("hydrates an authenticated host without a member capability", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"C".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));

    const stop = startRoomRealtime(ROOM_ID);
    await settle();

    expect(mocks.refreshMember).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.channels).toHaveLength(1);
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);
    mocks.channels[0].status("SUBSCRIBED");
    await settle();
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(true);
    stop();
  });

  it("resumes waiting edits after a refresh", async () => {
    const pending = Promise.withResolvers<RoomView>();
    mocks.refresh.mockReturnValueOnce(pending.promise);
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    expect(mocks.resumeEdits).not.toHaveBeenCalled();

    pending.resolve(view(1));
    await settle();

    expect(mocks.resumeEdits).toHaveBeenCalledWith(ROOM_ID);
    stop();
  });

  it("reads a burst once at its first tap and once more for the rest", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"D".repeat(43)}`;
    mocks.refresh.mockImplementationOnce(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    const active = Promise.withResolvers<RoomView>();
    mocks.refresh.mockReturnValueOnce(active.promise).mockImplementationOnce(successfulRefresh(5));

    mocks.channels[0].emit("assignment", { revision: 5 });
    mocks.channels[0].emit("assignment", { revision: 6 });
    mocks.channels[0].emit("assignment", { revision: 7 });
    expect(mocks.refresh).toHaveBeenCalledTimes(2);

    active.resolve(view(4));
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    stop();
  });

  describe("while other people tap", () => {
    async function openRoom(): Promise<() => void> {
      mocks.topic = `assignment:${ROOM_ID}:${"P".repeat(43)}`;
      mocks.refresh.mockImplementation(successfulRefresh(1));
      const stop = startRoomRealtime(ROOM_ID);
      await settle();
      mocks.channels[0].status("SUBSCRIBED");
      await vi.advanceTimersByTimeAsync(0);
      mocks.refresh.mockClear();
      return stop;
    }

    function shownRevision(): number | undefined {
      return useRoomStore.getState().rooms[ROOM_ID].view?.room.revision;
    }

    it("shows a tap at once when the table was quiet", async () => {
      const stop = await openRoom();
      for (const revision of [2, 3]) {
        mocks.refresh.mockImplementation(successfulRefresh(revision));
        mocks.channels[0].emit("assignment", { revision });
        await vi.advanceTimersByTimeAsync(0);
        expect(shownRevision()).toBe(revision);
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      stop();
    });

    it("reads at most once a second and still ends on the last tap", async () => {
      const stop = await openRoom();
      let latest = 1;
      mocks.refresh.mockImplementation(async () => successfulRefresh(latest)());
      for (let tap = 0; tap < 20; tap += 1) {
        latest += 1;
        mocks.channels[0].emit("assignment", { revision: latest });
        await vi.advanceTimersByTimeAsync(100);
      }
      await vi.advanceTimersByTimeAsync(1_000);

      expect(shownRevision()).toBe(21);
      expect(mocks.refresh).toHaveBeenCalledTimes(3);
      stop();
    });

    it("skips the read when the answer to an own tap already brought the rest", async () => {
      const stop = await openRoom();
      mocks.refresh.mockImplementation(successfulRefresh(2));
      mocks.channels[0].emit("assignment", { revision: 2 });
      await vi.advanceTimersByTimeAsync(0);

      mocks.channels[0].emit("assignment", { revision: 3 });
      useRoomStore.getState().install(view(4));
      mocks.channels[0].emit("assignment", { revision: 4 });
      await vi.advanceTimersByTimeAsync(2_000);

      expect(mocks.refresh).toHaveBeenCalledOnce();
      stop();
    });

    it("does not read again for a tap that a slow read already covers", async () => {
      const stop = await openRoom();
      const slow = Promise.withResolvers<RoomView>();
      mocks.refresh.mockReturnValueOnce(slow.promise);
      mocks.channels[0].emit("assignment", { revision: 2 });
      await vi.advanceTimersByTimeAsync(3_000);
      useRoomStore.getState().install(view(2));
      slow.resolve(view(2));
      await vi.advanceTimersByTimeAsync(2_000);

      expect(mocks.refresh).toHaveBeenCalledOnce();
      stop();
    });

    it("does not wait to read a room whose access changed", async () => {
      const stop = await openRoom();
      mocks.refresh.mockImplementation(successfulRefresh(2));
      mocks.channels[0].emit("assignment", { revision: 2 });
      await vi.advanceTimersByTimeAsync(0);
      mocks.channels[0].emit("access_changed", {});

      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      stop();
    });

    it("drops the waiting read when the person leaves the room", async () => {
      const stop = await openRoom();
      mocks.refresh.mockImplementation(successfulRefresh(2));
      mocks.channels[0].emit("assignment", { revision: 2 });
      mocks.channels[0].emit("assignment", { revision: 3 });
      stop();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(mocks.refresh).toHaveBeenCalledOnce();
    });
  });

  it("recovers a channel error through a snapshot and successor topic", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"E".repeat(43)}`;
    mocks.refresh.mockImplementationOnce(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    const firstChannel = mocks.channels[0];
    mocks.refresh.mockImplementationOnce(async () => {
      mocks.topic = `assignment:${ROOM_ID}:${"F".repeat(43)}`;
      return successfulRefresh(2)();
    });

    firstChannel.status("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(250);
    await settle();

    expect(mocks.removeChannel).toHaveBeenCalledWith(firstChannel);
    expect(mocks.channels).toHaveLength(2);
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);
    mocks.channels[1].status("SUBSCRIBED");
    await settle();
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(true);
    stop();
  });

  it("waits for the new topic when someone is taken out while an older read is on its way", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"N".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    mocks.channels[0].status("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);
    const olderRead = Promise.withResolvers<RoomView>();
    const newerRead = Promise.withResolvers<RoomView>();
    mocks.refresh.mockReturnValueOnce(olderRead.promise).mockReturnValueOnce(newerRead.promise);

    mocks.channels[0].emit("assignment", { revision: 2 });
    mocks.channels[0].emit("access_changed", {});
    olderRead.resolve(view(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);

    mocks.topic = `assignment:${ROOM_ID}:${"O".repeat(43)}`;
    newerRead.resolve(view(3));
    await vi.waitFor(() => expect(mocks.channels).toHaveLength(2));
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);
    mocks.channels[1].status("SUBSCRIBED");
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(true);
    stop();
  });

  it("backs off repeated channel failures until a subscription succeeds", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"J".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();

    mocks.channels[0].status("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(249);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);

    mocks.channels[1].status("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(499);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    stop();
  });

  it("tries about once a second while the server closes every join, and follows the room once it stops", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"M".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();

    for (let elapsedMs = 0; elapsedMs < 10_000; elapsedMs += 100) {
      mocks.channels.at(-1)?.status("SUBSCRIBED");
      mocks.channels.at(-1)?.status("CLOSED");
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(mocks.channels.length).toBeGreaterThanOrEqual(8);
    expect(mocks.channels.length).toBeLessThanOrEqual(11);
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);

    await vi.advanceTimersByTimeAsync(2_000);
    mocks.channels.at(-1)?.status("SUBSCRIBED");
    await settle();
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(true);
    stop();
  });

  it("clears a denied board and stops retrying", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"G".repeat(43)}`;
    mocks.refresh.mockRejectedValue(new RequestError("invalid_token"));

    startRoomRealtime(ROOM_ID);
    await settle();
    await vi.runAllTimersAsync();

    expect(mocks.clearAccess).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("refreshes on visible focus and disposal blocks late subscription", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"H".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    const beforeFocus = mocks.refresh.mock.calls.length;

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(mocks.refresh).toHaveBeenCalledTimes(beforeFocus + 1);

    const pending = Promise.withResolvers<RoomView>();
    mocks.refresh.mockReturnValueOnce(pending.promise);
    window.dispatchEvent(new Event("online"));
    stop();
    pending.resolve(view(3));
    await settle();
    expect(mocks.channels).toHaveLength(1);
  });

  it("stops every active room subscription on account reset", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"I".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    startRoomRealtime(ROOM_ID);
    await settle();

    stopAllRoomRealtime();

    expect(mocks.removeChannel).toHaveBeenCalledWith(mocks.channels[0]);
    expect(useRoomStore.getState().rooms[ROOM_ID].connected).toBe(false);
  });

  it("waits for a pending leave before joining the room topic", async () => {
    mocks.topic = `assignment:${ROOM_ID}:${"K".repeat(43)}`;
    mocks.refresh.mockImplementation(successfulRefresh(1));
    const stop = startRoomRealtime(ROOM_ID);
    await settle();
    const leave = Promise.withResolvers<string>();
    mocks.removeChannel.mockReturnValueOnce(leave.promise);

    mocks.topic = `assignment:${ROOM_ID}:${"L".repeat(43)}`;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(mocks.removeChannel).toHaveBeenCalledWith(mocks.channels[0]));
    await settle();
    expect(mocks.channels).toHaveLength(1);

    leave.resolve("ok");
    await vi.waitFor(() => expect(mocks.channels).toHaveLength(2));
    stop();
  });
});
