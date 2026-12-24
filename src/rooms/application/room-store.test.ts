import { beforeEach, describe, expect, it } from "vitest";
import type { RoomView } from "@/rooms/domain/room";
import { currentSession } from "@/shared/backend/session";
import { publishRoomChange } from "./load-room";
import { useRoomStore } from "./room-store";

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
      totalCents: 100,
      selfParticipantId: "participant-1",
      items: [],
      participants: [],
      claims: [],
      topic: `assignment:${ROOM_ID}:${"A".repeat(43)}`,
    },
  };
}

describe("assignment room store", () => {
  beforeEach(() => {
    useRoomStore.getState().reset();
  });

  it("installs only monotone revisions and strips the transport topic", () => {
    const store = useRoomStore.getState();
    expect(store.install(view(4))).toBe(true);
    expect(store.install(view(3))).toBe(false);

    const entry = useRoomStore.getState().rooms[ROOM_ID];
    expect(entry.view?.room.revision).toBe(4);
    expect(entry.view?.room.topic).toBeNull();
    expect(entry.status).toBe("ready");
  });

  it("drops a read response after a newer read starts", () => {
    const store = useRoomStore.getState();
    const first = store.beginRead(ROOM_ID);
    const second = useRoomStore.getState().beginRead(ROOM_ID);

    expect(useRoomStore.getState().install(view(2), first)).toBe(false);
    expect(useRoomStore.getState().install(view(3), second)).toBe(true);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.revision).toBe(3);
  });

  it("drops every late response after reset", () => {
    const attempt = useRoomStore.getState().beginRead(ROOM_ID);
    useRoomStore.getState().reset();

    expect(useRoomStore.getState().install(view(1), attempt)).toBe(false);
    expect(useRoomStore.getState().rooms[ROOM_ID]).toBeUndefined();
  });

  it("does not recreate a removed room when connection cleanup finishes", () => {
    useRoomStore.getState().install(view(1));
    useRoomStore.getState().remove(ROOM_ID);

    useRoomStore.getState().setConnected(ROOM_ID, false);

    expect(useRoomStore.getState().rooms[ROOM_ID]).toBeUndefined();
  });

  it("merges a second edit on the same item", () => {
    useRoomStore.getState().install(view(1));
    useRoomStore.getState().putEdit(ROOM_ID, "item-1", { kind: "members", changes: { "participant-1": true } });
    useRoomStore.getState().putEdit(ROOM_ID, "item-1", { kind: "members", changes: { "participant-2": false } });

    expect(useRoomStore.getState().rooms[ROOM_ID].edits).toEqual({
      "item-1": { kind: "members", changes: { "participant-1": true, "participant-2": false } },
    });
  });

  it("installs a change that lands during a refresh", () => {
    useRoomStore.getState().install(view(1));
    const { epoch } = useRoomStore.getState();
    useRoomStore.getState().beginRead(ROOM_ID);

    expect(publishRoomChange(view(2), epoch, currentSession())).toBe(true);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.revision).toBe(2);
  });

  it("does not bring back a removed room with a late change", () => {
    useRoomStore.getState().install(view(1));
    const { epoch } = useRoomStore.getState();
    useRoomStore.getState().remove(ROOM_ID);

    expect(publishRoomChange(view(2), epoch, currentSession())).toBe(false);
    expect(useRoomStore.getState().rooms[ROOM_ID]).toBeUndefined();
  });

  it("invalidates one room without changing another", () => {
    const other = {
      ...view(1),
      room: { ...view(1).room, id: "room-2" },
    } satisfies RoomView;
    const firstAttempt = useRoomStore.getState().beginRead(ROOM_ID);
    useRoomStore.getState().install(other);
    useRoomStore.getState().remove(ROOM_ID);

    expect(useRoomStore.getState().install(view(2), firstAttempt)).toBe(false);
    expect(useRoomStore.getState().rooms["room-2"].view).toEqual({
      ...other,
      room: { ...other.room, topic: null },
    });
  });
  it("derives claim activity only from a newer accepted snapshot", () => {
    const initial = {
      ...view(1),
      room: {
        ...view(1).room,
        items: [
          {
            id: "item-1",
            ordinal: 0,
            revision: 1,
            description: "Batata",
            quantityMilliunits: 1_000,
            unitPriceCents: 100,
            totalPriceCents: 100,
            splitMode: "per_unit",
          },
        ],
        participants: [
          {
            id: "participant-1",
            ordinal: 0,
            displayName: "Ana",
            avatarUrl: null,
            isGuest: false,
            erased: false,
            removed: false,
            done: false,
          },
        ],
        claims: [{ itemId: "item-1", participantId: "participant-1", ticks: 0 }],
      },
    } satisfies RoomView;
    const updated = {
      ...initial,
      room: {
        ...initial.room,
        revision: 2,
        claims: [{ itemId: "item-1", participantId: "participant-1", ticks: 60 }],
      },
    };

    const store = useRoomStore.getState();
    store.install(initial);
    store.install(updated);
    expect(useRoomStore.getState().rooms[ROOM_ID].latestActivity).toMatchObject({
      kind: "claims",
      revision: 2,
      changes: [
        {
          itemId: "item-1",
          participantId: "participant-1",
          beforeTicks: 0,
          afterTicks: 60,
        },
      ],
    });

    store.install({ ...updated, room: { ...updated.room, revision: 2, claims: [] } });
    expect(useRoomStore.getState().rooms[ROOM_ID].latestActivity).toMatchObject({
      kind: "claims",
      revision: 2,
    });
  });

  it("coalesces nearby joins into one visible burst", () => {
    const initial = view(1);
    const firstJoin = {
      ...initial,
      room: {
        ...initial.room,
        revision: 2,
        participants: [
          {
            id: "participant-1",
            ordinal: 0,
            displayName: "Ana",
            avatarUrl: null,
            isGuest: false,
            erased: false,
            removed: false,
            done: false,
          },
        ],
      },
    } satisfies RoomView;
    const secondJoin = {
      ...firstJoin,
      room: {
        ...firstJoin.room,
        revision: 3,
        participants: [
          ...firstJoin.room.participants,
          {
            id: "participant-2",
            ordinal: 1,
            displayName: "Bia",
            avatarUrl: null,
            isGuest: true,
            erased: false,
            removed: false,
            done: false,
          },
        ],
      },
    };
    const store = useRoomStore.getState();
    store.install(initial);
    store.install(firstJoin);
    store.install(secondJoin);
    expect(useRoomStore.getState().rooms[ROOM_ID].latestActivity).toMatchObject({
      kind: "joined",
      participantIds: ["participant-1", "participant-2"],
      revision: 3,
    });
  });
  it("uses a neutral activity for independent join and removal deltas", () => {
    const initial = {
      ...view(1),
      room: {
        ...view(1).room,
        participants: [
          {
            id: "participant-1",
            ordinal: 0,
            displayName: "Ana",
            avatarUrl: null,
            isGuest: false,
            erased: false,
            removed: false,
            done: false,
          },
          {
            id: "participant-2",
            ordinal: 1,
            displayName: "Bia",
            avatarUrl: null,
            isGuest: true,
            erased: false,
            removed: false,
            done: false,
          },
        ],
      },
    } satisfies RoomView;
    const mixed = {
      ...initial,
      room: {
        ...initial.room,
        revision: 2,
        participants: [
          initial.room.participants[0],
          { ...initial.room.participants[1], removed: true },
          {
            id: "participant-3",
            ordinal: 2,
            displayName: "Caio",
            avatarUrl: null,
            isGuest: true,
            erased: false,
            removed: false,
            done: false,
          },
        ],
      },
    };

    const store = useRoomStore.getState();
    store.install(initial);
    store.install(mixed);

    expect(useRoomStore.getState().rooms[ROOM_ID].latestActivity).toMatchObject({
      kind: "updated",
      revision: 2,
    });
  });
});
