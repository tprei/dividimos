"use client";

import { create } from "zustand";
import { type ItemEdit, type ItemEdits, itemShares, mergeItemEdit, type ServerItem } from "@/rooms/domain/item-edits";
import type { RecentRoomActivity, RoomView } from "@/rooms/domain/room";
import { deriveRoomActivity } from "@/rooms/domain/room-activity";

import type { RequestErrorCode } from "@/shared/kernel/request-error";
export type RoomLoadStatus = "idle" | "loading" | "ready" | "error";

export interface RoomEntry {
  view: RoomView | null;
  status: RoomLoadStatus;
  connected: boolean;
  edits: ItemEdits;
  saveStalled: boolean;
  errorCode: RequestErrorCode | null;
  latestActivity: RecentRoomActivity | null;
}

export interface RoomAttempt {
  epoch: number;
  generation: number;
}

interface RoomState {
  rooms: Record<string, RoomEntry>;
  generations: Record<string, number>;
  epoch: number;
  beginRead(roomId: string): RoomAttempt;
  capture(roomId: string): RoomAttempt;
  isCurrent(roomId: string, attempt: RoomAttempt): boolean;
  install(view: RoomView, attempt?: RoomAttempt): boolean;
  fail(roomId: string, code: RequestErrorCode, attempt: RoomAttempt): boolean;
  setConnected(roomId: string, connected: boolean): void;
  putEdit(roomId: string, itemId: string, edit: ItemEdit): void;
  dropEdit(roomId: string, itemId: string): void;
  amendEdit(roomId: string, itemId: string, amend: (edit: ItemEdit) => ItemEdit): void;
  setSaveStalled(roomId: string, stalled: boolean): void;
  invalidate(roomId: string): void;
  remove(roomId: string): void;
  reset(): void;
}

const EMPTY_ENTRY: RoomEntry = {
  view: null,
  status: "idle",
  connected: false,
  edits: {},
  saveStalled: false,
  errorCode: null,
  latestActivity: null,
};

function entryFor(rooms: Record<string, RoomEntry>, roomId: string): RoomEntry {
  return rooms[roomId] ?? EMPTY_ENTRY;
}

function patchRoom(
  state: RoomState,
  roomId: string,
  change: (entry: RoomEntry) => Partial<RoomEntry> | null,
): RoomState | Pick<RoomState, "rooms"> {
  const entry = state.rooms[roomId];
  const patch = entry ? change(entry) : null;
  if (!patch) return state;
  return { rooms: { ...state.rooms, [roomId]: { ...entry, ...patch } } };
}

function serverItem(view: RoomView | null, itemId: string): ServerItem | undefined {
  const item = view?.room.items.find((candidate) => candidate.id === itemId);
  return view && item ? { item, shares: itemShares(view.room, itemId) } : undefined;
}

function withoutTopic(view: RoomView): RoomView {
  return { ...view, room: { ...view.room, topic: null } };
}

function sameRoomIdentity(previous: RoomView, next: RoomView): boolean {
  return (
    previous.role === next.role &&
    previous.room.id === next.room.id &&
    previous.room.selfParticipantId === next.room.selfParticipantId
  );
}

export const useRoomStore = create<RoomState>((set, get) => ({
  rooms: {},
  generations: {},
  epoch: 0,

  beginRead(roomId) {
    const generation = (get().generations[roomId] ?? 0) + 1;
    set((state) => ({
      generations: { ...state.generations, [roomId]: generation },
      rooms: {
        ...state.rooms,
        [roomId]: {
          ...entryFor(state.rooms, roomId),
          status: "loading",
          errorCode: null,
        },
      },
    }));
    return { epoch: get().epoch, generation };
  },

  capture(roomId) {
    return {
      epoch: get().epoch,
      generation: get().generations[roomId] ?? 0,
    };
  },

  isCurrent(roomId, attempt) {
    const state = get();
    return state.epoch === attempt.epoch && (state.generations[roomId] ?? 0) === attempt.generation;
  },

  install(view, attempt) {
    const roomId = view.room.id;
    if (attempt && !get().isCurrent(roomId, attempt)) return false;
    const currentEntry = entryFor(get().rooms, roomId);
    const existing = currentEntry.view;
    if (existing && existing.room.revision > view.room.revision) return false;

    let latestActivity: RecentRoomActivity | null = null;
    if (existing && sameRoomIdentity(existing, view)) {
      latestActivity = currentEntry.latestActivity;
      if (view.room.revision > existing.room.revision) {
        latestActivity = deriveRoomActivity(existing.room, view.room, latestActivity, Date.now());
      }
    }

    set((state) => ({
      rooms: {
        ...state.rooms,
        [roomId]: {
          ...entryFor(state.rooms, roomId),
          view: withoutTopic(view),
          status: "ready",
          errorCode: null,
          latestActivity,
        },
      },
    }));
    return true;
  },

  fail(roomId, code, attempt) {
    if (!get().isCurrent(roomId, attempt)) return false;
    set((state) => ({
      rooms: {
        ...state.rooms,
        [roomId]: {
          ...entryFor(state.rooms, roomId),
          status: "error",
          errorCode: code,
        },
      },
    }));
    return true;
  },

  setConnected(roomId, connected) {
    set((state) => patchRoom(state, roomId, () => ({ connected })));
  },

  putEdit(roomId, itemId, edit) {
    set((state) =>
      patchRoom(state, roomId, ({ edits, view }) => ({
        edits: { ...edits, [itemId]: mergeItemEdit(edits[itemId], edit, serverItem(view, itemId)) },
      })),
    );
  },

  dropEdit(roomId, itemId) {
    set((state) =>
      patchRoom(state, roomId, ({ edits, saveStalled }) => {
        if (!(itemId in edits)) return null;
        const rest = { ...edits };
        delete rest[itemId];
        return { edits: rest, saveStalled: saveStalled && Object.keys(rest).length > 0 };
      }),
    );
  },

  amendEdit(roomId, itemId, amend) {
    set((state) =>
      patchRoom(state, roomId, ({ edits }) => {
        const edit = edits[itemId];
        if (!edit) return null;
        const next = amend(edit);
        return next === edit ? null : { edits: { ...edits, [itemId]: next } };
      }),
    );
  },

  setSaveStalled(roomId, saveStalled) {
    set((state) => patchRoom(state, roomId, (entry) => (entry.saveStalled === saveStalled ? null : { saveStalled })));
  },

  invalidate(roomId) {
    set((state) => ({
      generations: {
        ...state.generations,
        [roomId]: (state.generations[roomId] ?? 0) + 1,
      },
    }));
  },

  remove(roomId) {
    set((state) => {
      const rooms = { ...state.rooms };
      delete rooms[roomId];
      return {
        rooms,
        generations: {
          ...state.generations,
          [roomId]: (state.generations[roomId] ?? 0) + 1,
        },
      };
    });
  },

  reset() {
    set((state) => ({ rooms: {}, generations: {}, epoch: state.epoch + 1 }));
  },
}));
