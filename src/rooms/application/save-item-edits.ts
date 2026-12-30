import { loadRoom } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import { sendItemWrite } from "@/rooms/application/send-item-write";
import {
  applyItemEdits,
  asksMoreThanFree,
  claimLanded,
  crowdedOut,
  type ItemEdit,
  itemShares,
  itemWrites,
  type ItemWrite,
  ownModeLanded,
  type UnitMove,
  withoutMember,
  withoutRequest,
  withoutSentClaim,
  withUnitLanded,
} from "@/rooms/domain/item-edits";
import { anotherUnit } from "@/rooms/domain/pick-line";
import type { RoomItem, RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";

export type RoomEditFailure = { itemId: string; reason: "taken" | "split_changed" | "rejected"; error: RequestError };
export type SettleOutcome = "saved" | "offline" | "refused";
export type RoomPickMove = { fromItemId: string; toItemId: string; participantId: string };

interface Worker {
  key: string;
  roomId: string;
  itemId: string;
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
const moveListeners = new Map<string, Set<(move: RoomPickMove) => void>>();
const refusals = new Map<string, number>();
let limited = writeLimit(MAX_WRITES_ON_THE_WAY);

function isRunning(worker: Worker): boolean {
  return workers.get(worker.key) === worker;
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

async function until(isMet: () => boolean): Promise<void> {
  if (isMet()) return;
  const met = Promise.withResolvers<void>();
  const stop = useRoomStore.subscribe(() => {
    if (!isMet()) return;
    stop();
    met.resolve();
  });
  await met.promise;
}

function moveOf(roomId: string, itemId: string): UnitMove | undefined {
  const edit = useRoomStore.getState().rooms[roomId]?.edits[itemId];
  return edit?.kind === "members" ? edit.move : undefined;
}

/**
 * Whether another unit's worker is moving someone here: its one write fills this unit too. A unit that someone is
 * leaving sends its own move first, so two of them never wait for each other.
 */
function awaitsMove(worker: Worker): boolean {
  const { roomId, itemId } = worker;
  if (!isRunning(worker) || moveOf(roomId, itemId)) return false;
  const edited = Object.keys(useRoomStore.getState().rooms[roomId]?.edits ?? {});
  return edited.some((fromItemId) => moveOf(roomId, fromItemId)?.toItemId === itemId);
}

function readPending(worker: Worker) {
  if (!isRunning(worker)) return null;
  const entry = useRoomStore.getState().rooms[worker.roomId];
  const view = entry?.view;
  const item = view?.room.items.find((candidate) => candidate.id === worker.itemId);
  const edit = entry?.edits[worker.itemId];
  return view && item && edit ? { view, item, edit } : null;
}

function abandon(worker: Worker): void {
  retire(worker);
  useRoomStore.getState().dropEdit(worker.roomId, worker.itemId);
}

function amend(worker: Worker, change: (edit: ItemEdit) => ItemEdit): void {
  useRoomStore.getState().amendEdit(worker.roomId, worker.itemId, change);
}

function report(worker: Worker, reason: RoomEditFailure["reason"], error: RequestError): void {
  for (const listener of listeners.get(worker.roomId) ?? []) listener({ itemId: worker.itemId, reason, error });
}

/** Counted before the edit is dropped, so whoever is settling sees the refusal. */
function refuse(worker: Worker): void {
  countRefusal(worker);
  const move = moveOf(worker.roomId, worker.itemId);
  if (move) giveUpUnit(worker.roomId, move);
  abandon(worker);
}

function giveUpUnit(roomId: string, { participantId, toItemId }: UnitMove): void {
  useRoomStore.getState().amendEdit(roomId, toItemId, (edit) => withoutRequest(edit, participantId));
}

function countRefusal({ roomId }: Worker): void {
  refusals.set(roomId, (refusals.get(roomId) ?? 0) + 1);
}

function fail(worker: Worker, reason: RoomEditFailure["reason"], error: RequestError): void {
  refuse(worker);
  report(worker, reason, error);
}

function guardOf(edit: ItemEdit): number | undefined {
  if (edit.kind === "split") return edit.revision;
  return edit.kind === "members" ? edit.expected : undefined;
}

function conflictReason(edit: ItemEdit): RoomEditFailure["reason"] {
  return edit.kind === "members" && edit.taking ? "taken" : "split_changed";
}

function moveGuard(worker: Worker, revision: number): void {
  amend(worker, (edit) => {
    const guard = guardOf(edit);
    if (guard === undefined || guard === revision) return edit;
    return edit.kind === "split" ? { ...edit, revision } : { ...edit, expected: revision };
  });
}

function dropGuard(worker: Worker): void {
  amend(worker, (edit) => {
    if (edit.kind !== "members") return edit;
    return { kind: "members", changes: edit.changes, whole: edit.whole, move: edit.move };
  });
}

function followOwnWrite(worker: Worker, answer: RoomView, sent: ItemEdit, latest: ItemEdit): void {
  const item = answer.room.items.find((candidate) => candidate.id === worker.itemId);
  if (!item) return;
  if (latest.kind === "members" && latest.trailing && itemWrites(answer, item, sent).length === 0) {
    dropGuard(worker);
  } else {
    moveGuard(worker, item.revision);
  }
}

function newestAnswer(outcomes: readonly PromiseSettledResult<RoomView | null>[]): RoomView {
  return outcomes
    .flatMap((outcome) => (outcome.status === "fulfilled" && outcome.value ? [outcome.value] : []))
    .reduce((latest, view) => (view.room.revision > latest.room.revision ? view : latest));
}

/** `shownOn` is the unit the person is on screen, which is not the worker's own after a move that was refused. */
function moveToAnotherUnit(worker: Worker, participantId: string, shownOn = worker.itemId): void {
  const { roomId, itemId } = worker;
  const shown = readShownRoom(roomId);
  const next = shown && anotherUnit(shown.room, itemId, participantId);
  amend(worker, (edit) => withoutMember(edit, participantId, next?.itemId));
  if (next) {
    editRoomItem({ roomId, ...next });
    for (const listener of moveListeners.get(roomId) ?? []) {
      listener({ fromItemId: shownOn, toItemId: next.itemId, participantId });
    }
    return;
  }
  countRefusal(worker);
  report(worker, "taken", new RequestError("item_unavailable"));
}

function rememberSent(worker: Worker, view: RoomView, edit: ItemEdit, write: ItemWrite): void {
  if (edit.kind === "units" && (write.kind === "claim" || write.kind === "claims")) {
    const held = itemShares(view.room, worker.itemId);
    const claims = (write.kind === "claim" ? [write] : write.shares).map(({ participantId, ticks }) => ({
      participantId,
      ticks,
      from: held.find((share) => share.participantId === participantId)?.ticks ?? 0,
    }));
    const sent = { claims, revision: write.revision };
    amend(worker, (pending) => (pending.kind === "units" ? { ...pending, sent } : pending));
  } else if (edit.kind === "split" && write.kind === "mode") {
    const modeSent = { revision: write.revision, shares: itemShares(view.room, worker.itemId) };
    amend(worker, (pending) => (pending.kind === "split" ? { ...pending, modeSent } : pending));
  }
}

function writesFor(view: RoomView, item: RoomItem, edit: ItemEdit): ItemWrite[] {
  if (edit.kind !== "units" || !edit.sent) return itemWrites(view, item, edit);
  const { claims, revision } = edit.sent;
  const shares = claims.map(({ participantId, ticks }) => ({ participantId, ticks }));
  if (shares.length > 1) return [{ kind: "claims", shares, revision }];
  return [{ kind: "claim", ...shares[0], revision }];
}

async function work(worker: Worker): Promise<void> {
  let outages = 0;
  let conflicts = 0;
  for (;;) {
    while (worker.dueAt > performance.now()) await nap(worker, worker.dueAt - performance.now());
    if (awaitsMove(worker)) await until(() => !awaitsMove(worker));
    const pending = readPending(worker);
    if (!pending) return retire(worker);
    const { view, item, edit } = pending;
    const sent = edit.kind === "units" ? edit.sent : undefined;
    if (sent && claimLanded(view.room, item, sent)) {
      amend(worker, (current) => withoutSentClaim(current, true));
      continue;
    }
    if (!sent && asksMoreThanFree(view, item, edit)) {
      return fail(worker, "taken", new RequestError("item_unavailable"));
    }
    const writes = writesFor(view, item, edit);
    if (writes.length === 0) {
      const crowdedId = crowdedOut(view.room, item, edit);
      if (crowdedId === null) return abandon(worker);
      moveToAnotherUnit(worker, crowdedId);
      continue;
    }
    const guard = guardOf(edit);
    if (guard !== undefined && guard !== item.revision) {
      if (edit.kind !== "split" || !edit.modeSent || !ownModeLanded(view.room, item, edit.modeSent)) {
        return fail(worker, conflictReason(edit), new RequestError("stale_version"));
      }
      moveGuard(worker, item.revision);
      continue;
    }

    const outcomes = await Promise.allSettled(
      writes.map((write) =>
        limited(async () => {
          if (!isRunning(worker)) return null;
          rememberSent(worker, view, edit, write);
          return sendItemWrite(worker.roomId, worker.itemId, write);
        }),
      ),
    );
    const current = readPending(worker);
    if (!current) return retire(worker);

    const errors = outcomes.flatMap((outcome) => {
      if (outcome.status === "fulfilled") return [];
      const { reason } = outcome;
      return [reason instanceof RequestError ? reason : new RequestError("unknown", { cause: reason })];
    });
    const error = errors.find((candidate) => candidate.code !== "network") ?? errors.at(0);
    if (error?.code !== "network") amend(worker, (latest) => withoutSentClaim(latest, !error));
    if (!error) {
      useRoomStore.getState().setSaveStalled(worker.roomId, false);
      const answer = newestAnswer(outcomes);
      const { room } = answer;
      const answered = room.items.find((candidate) => candidate.id === item.id);
      const [write] = writes;
      if (write.kind === "move") {
        const { toItemId } = write;
        useRoomStore.getState().amendEdit(worker.roomId, toItemId, (latest) => withUnitLanded(latest, room, toItemId));
      }
      if (answered) {
        const awaitsOwnMode = edit.kind === "split" && writes[0].kind === "mode";
        if (!awaitsOwnMode || current.edit.kind === "members") followOwnWrite(worker, answer, edit, current.edit);
        const crowdedId = crowdedOut(room, answered, current.edit);
        if (crowdedId === null) amend(worker, (latest) => withUnitLanded(latest, room, item.id));
        else moveToAnotherUnit(worker, crowdedId);
      }
      outages = 0;
      conflicts = 0;
    } else if (error.code === "network") {
      if (edit.kind === "members" && outcomes.some((outcome) => outcome.status === "fulfilled" && outcome.value)) {
        followOwnWrite(worker, newestAnswer(outcomes), edit, current.edit);
      }
      useRoomStore.getState().setSaveStalled(worker.roomId, true);
      await nap(worker, Math.min(1_000 * 2 ** outages, MAX_BACKOFF_MS));
      outages += 1;
    } else if (error.code === "stale_version" || error.code === "invalid_operation") {
      if (guardOf(current.edit) !== undefined) {
        if (itemWrites(current.view, current.item, current.edit).length > 0) {
          return fail(worker, conflictReason(current.edit), error);
        }
      } else if (conflicts === MAX_CONFLICT_RETRIES) {
        return fail(worker, "rejected", error);
      }
      conflicts += 1;
    } else if (error.code === "item_unavailable") {
      const [write] = writes;
      if (write.kind !== "move") return fail(worker, "taken", error);
      giveUpUnit(worker.roomId, write);
      moveToAnotherUnit(worker, write.participantId, write.toItemId);
    } else {
      const { epoch } = useRoomStore.getState();
      refuse(worker);
      await loadRoom(worker.roomId).catch(() => undefined);
      if (useRoomStore.getState().epoch === epoch) report(worker, "rejected", error);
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
  const worker = existing ?? { key, roomId, itemId, dueAt: 0, wake: null };
  if (edit.kind === "split") {
    worker.dueAt = performance.now() + SPLIT_REST_MS;
  } else {
    worker.dueAt = 0;
    worker.wake?.();
  }
  if (existing) return;
  workers.set(key, worker);
  void work(worker);
}

export function settleRoomEdits(roomId: string): Promise<SettleOutcome> {
  const refusedBefore = refusals.get(roomId) ?? 0;
  const outcome = (): SettleOutcome | null => {
    const entry = useRoomStore.getState().rooms[roomId];
    const saved = !entry || Object.keys(entry.edits).length === 0;
    if (!saved && !entry.saveStalled) return null;
    if ((refusals.get(roomId) ?? 0) !== refusedBefore) return "refused";
    return saved ? "saved" : "offline";
  };
  const now = outcome();
  if (now !== null) return Promise.resolve(now);
  const later = Promise.withResolvers<SettleOutcome>();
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

function listen<Event>(
  registry: Map<string, Set<(event: Event) => void>>,
  roomId: string,
  listener: (event: Event) => void,
): () => void {
  const registered = registry.get(roomId) ?? new Set();
  registry.set(roomId, registered.add(listener));
  return () => {
    registered.delete(listener);
    if (registered.size === 0 && registry.get(roomId) === registered) registry.delete(roomId);
  };
}

export function onRoomEditFailure(roomId: string, listener: (failure: RoomEditFailure) => void): () => void {
  return listen(listeners, roomId, listener);
}

export function onRoomPickMoved(roomId: string, listener: (move: RoomPickMove) => void): () => void {
  return listen(moveListeners, roomId, listener);
}

export function resetRoomEdits(): void {
  const stopped = [...workers.values()];
  workers.clear();
  refusals.clear();
  limited = writeLimit(MAX_WRITES_ON_THE_WAY);
  for (const worker of stopped) worker.wake?.();
}
