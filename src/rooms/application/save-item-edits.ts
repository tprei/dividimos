import { setRoomClaim, setRoomItemClaims, setRoomItemSplitMode, setRoomShareMember } from "@/rooms/application/claim-item";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import { loadRoom } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import { applyItemEdits, asksMoreThanFree, type ItemEdit, itemWrites, type ItemWrite } from "@/rooms/domain/item-edits";
import type { RoomView } from "@/rooms/domain/room";
import { currentSession, type Session } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

export type RoomEditFailure = { itemId: string; reason: "taken" | "split_changed" | "rejected"; error: RequestError };

interface Worker {
  key: string;
  roomId: string;
  itemId: string;
  session: Session;
  dueAt: number;
  wake: (() => void) | null;
}

const SPLIT_REST_MS = 400;
const MAX_BACKOFF_MS = 8_000;
const MAX_CONFLICT_RETRIES = 3;
const MAX_WRITES_ON_THE_WAY = 4;

function writeLimit(size: number) {
  const waiting: Array<() => void> = [];
  let free = size;
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (free > 0) free -= 1;
    else {
      const turn = Promise.withResolvers<void>();
      waiting.push(turn.resolve);
      await turn.promise;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

const workers = new Map<string, Worker>();
const listeners = new Map<string, Set<(failure: RoomEditFailure) => void>>();
let limited = writeLimit(MAX_WRITES_ON_THE_WAY);

function isRunning(worker: Worker): boolean {
  return workers.get(worker.key) === worker && worker.session.isCurrent();
}

function retire(worker: Worker): void {
  if (workers.get(worker.key) === worker) workers.delete(worker.key);
}

function nap(worker: Worker, milliseconds: number): Promise<void> {
  const rest = Promise.withResolvers<void>();
  const finish = () => {
    clearTimeout(timer);
    worker.wake = null;
    rest.resolve();
  };
  const timer = setTimeout(finish, milliseconds);
  worker.wake = finish;
  return rest.promise;
}

function readPending(worker: Worker) {
  if (!isRunning(worker)) return null;
  const entry = useRoomStore.getState().rooms[worker.roomId];
  const view = entry?.view;
  const item = view?.room.items.find((candidate) => candidate.id === worker.itemId);
  const edit = entry?.edits[worker.itemId];
  return view && item && edit ? { view, item, edit } : null;
}

function sendWrite({ roomId, itemId }: Worker, write: ItemWrite): Promise<RoomView> {
  switch (write.kind) {
    case "member":
      return setRoomShareMember({ roomId, itemId, participantId: write.participantId, member: write.member });
    case "claim":
      return setRoomClaim({
        roomId,
        itemId,
        participantId: write.participantId,
        expectedItemRevision: write.revision,
        ticks: write.ticks,
      });
    case "claims":
      return setRoomItemClaims({ roomId, itemId, expectedItemRevision: write.revision, shares: write.shares });
    case "mode":
      return setRoomItemSplitMode({ roomId, itemId, expectedItemRevision: write.revision, splitMode: write.mode });
    case "leftovers":
      return splitRoomLeftovers({
        roomId,
        items: [{ itemId, expectedItemRevision: write.revision }],
        participantIds: write.participantIds,
      });
  }
}

function abandon(worker: Worker): void {
  retire(worker);
  useRoomStore.getState().dropEdit(worker.roomId, worker.itemId);
}

function report(worker: Worker, reason: RoomEditFailure["reason"], error: RequestError): void {
  for (const listener of listeners.get(worker.roomId) ?? []) listener({ itemId: worker.itemId, reason, error });
}

function fail(worker: Worker, reason: RoomEditFailure["reason"], error: RequestError): void {
  abandon(worker);
  report(worker, reason, error);
}

function moveToNewestRevision(worker: Worker, views: readonly RoomView[]): void {
  const newest = views.reduce((latest, view) => (view.room.revision > latest.room.revision ? view : latest));
  const item = newest.room.items.find((candidate) => candidate.id === worker.itemId);
  if (item) useRoomStore.getState().moveSplitRevision(worker.roomId, worker.itemId, item.revision);
}

async function work(worker: Worker): Promise<void> {
  let outages = 0;
  let conflicts = 0;
  for (;;) {
    while (worker.dueAt > Date.now()) await nap(worker, worker.dueAt - Date.now());
    const pending = readPending(worker);
    if (!pending) return retire(worker);
    const { view, item, edit } = pending;
    if (asksMoreThanFree(view, item, edit)) {
      return fail(worker, "taken", new RequestError("item_unavailable"));
    }
    const writes = itemWrites(view, item, edit);
    if (writes.length === 0) return abandon(worker);
    if (edit.kind === "split" && edit.revision !== item.revision) {
      return fail(worker, "split_changed", new RequestError("stale_version"));
    }

    const outcomes = await Promise.allSettled(
      writes.map((write) => limited(async () => (isRunning(worker) ? sendWrite(worker, write) : null))),
    );
    const current = readPending(worker);
    if (!current) return retire(worker);

    const errors = outcomes.flatMap((outcome) => {
      if (outcome.status === "fulfilled") return [];
      const { reason } = outcome;
      return [reason instanceof RequestError ? reason : new RequestError("unknown", { cause: reason })];
    });
    const error = errors.find((candidate) => candidate.code !== "network") ?? errors.at(0);
    if (!error) {
      useRoomStore.getState().setSaveStalled(worker.roomId, false);
      moveToNewestRevision(
        worker,
        outcomes.flatMap((outcome) => (outcome.status === "fulfilled" && outcome.value ? [outcome.value] : [])),
      );
      outages = 0;
      conflicts = 0;
    } else if (error.code === "network") {
      useRoomStore.getState().setSaveStalled(worker.roomId, true);
      await nap(worker, Math.min(1_000 * 2 ** outages, MAX_BACKOFF_MS));
      outages += 1;
    } else if (error.code === "stale_version" || error.code === "invalid_operation") {
      if (current.edit.kind === "split") {
        if (itemWrites(current.view, current.item, current.edit).length > 0) {
          return fail(worker, "split_changed", error);
        }
      } else if (conflicts === MAX_CONFLICT_RETRIES) {
        return fail(worker, "rejected", error);
      }
      conflicts += 1;
    } else if (error.code === "item_unavailable") {
      return fail(worker, "taken", error);
    } else {
      abandon(worker);
      await loadRoom(worker.roomId).catch(() => undefined);
      if (worker.session.isCurrent()) report(worker, "rejected", error);
      return;
    }
  }
}

export function readShownRoom(roomId: string): RoomView | null {
  const entry = useRoomStore.getState().rooms[roomId];
  return entry?.view ? applyItemEdits(entry.view, entry.edits) : null;
}

export function editRoomItem({ roomId, itemId, edit }: { roomId: string; itemId: string; edit: ItemEdit }): void {
  useRoomStore.getState().putEdit(roomId, itemId, edit);
  const key = `${roomId}/${itemId}`;
  const existing = workers.get(key);
  const worker = existing ?? { key, roomId, itemId, session: currentSession(), dueAt: 0, wake: null };
  if (edit.kind === "split") {
    worker.dueAt = Date.now() + SPLIT_REST_MS;
  } else {
    worker.dueAt = 0;
    worker.wake?.();
  }
  if (existing) return;
  workers.set(key, worker);
  void work(worker);
}

export function settleRoomEdits(roomId: string): Promise<boolean> {
  const outcome = (): boolean | null => {
    const entry = useRoomStore.getState().rooms[roomId];
    if (!entry || Object.keys(entry.edits).length === 0) return true;
    return entry.saveStalled ? false : null;
  };
  const now = outcome();
  if (now !== null) return Promise.resolve(now);
  const later = Promise.withResolvers<boolean>();
  const stop = useRoomStore.subscribe(() => {
    const settled = outcome();
    if (settled === null) return;
    stop();
    later.resolve(settled);
  });
  return later.promise;
}

export function resumeRoomEdits(roomId: string): void {
  for (const worker of workers.values()) {
    if (worker.roomId === roomId) worker.wake?.();
  }
}

export function onRoomEditFailure(roomId: string, listener: (failure: RoomEditFailure) => void): () => void {
  const registered = listeners.get(roomId) ?? new Set();
  listeners.set(roomId, registered.add(listener));
  return () => {
    registered.delete(listener);
    if (registered.size === 0 && listeners.get(roomId) === registered) listeners.delete(roomId);
  };
}

export function resetRoomEdits(): void {
  const stopped = [...workers.values()];
  workers.clear();
  limited = writeLimit(MAX_WRITES_ON_THE_WAY);
  for (const worker of stopped) worker.wake?.();
}
