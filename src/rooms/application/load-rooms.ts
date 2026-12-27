import { decodeOpenRooms, decodeHostedRooms } from "@/rooms/infrastructure/room-wire";
import { rpc } from "@/shared/backend/rpc";
import {
  invalidateReadAttempts,
  beginRead,
  trackedRead,
  readAttemptsNow,
  currentReadAttempt,
} from "@/store/read-status";
import { openListedRooms, openListedSummaries } from "./open-listed-rooms";
import { useAppStore } from "@/store/app-store";
import { openRoomsReadKey, HOSTED_ROOMS_READ_KEY, MY_OPEN_ROOMS_READ_KEY } from "@/store/read-keys";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember } from "@/groups/domain/membership";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import type { OpenRoom } from "@/rooms/domain/room";

const inFlightOpenRooms = new Map<string, Promise<void>>();
let inFlightHostedRooms: Promise<void> | null = null;
let pendingHostedRooms: Promise<void> | null = null;
let inFlightMyOpenRooms: Promise<void> | null = null;
let pendingMyOpenRooms: Promise<void> | null = null;

export function invalidateSyncReads(): void {
  invalidateReadAttempts();
  inFlightOpenRooms.clear();
  inFlightHostedRooms = null;
  pendingHostedRooms = null;
  inFlightMyOpenRooms = null;
  pendingMyOpenRooms = null;
}

/** The viewer's own rooms open with the account keys, so a group key changes nothing for them. */
function groupsWithSealedRooms(rooms: OpenRoom[]): Set<string> {
  const viewerId = useAppStore.getState().me?.id;
  return new Set(rooms.flatMap(({ locked, groupId, host }) =>
    locked && groupId !== null && host.id !== viewerId ? [groupId] : []));
}

/** Reads a group's open rooms again when a key opened and one of them is still sealed. */
export function reopenSealedRooms(): void {
  const listed = Object.values(useAppStore.getState().openAssignmentRoomsByGroupId).flat();
  for (const groupId of groupsWithSealedRooms(listed)) void loadOpenRooms(groupId);
}

/** A key that opened during the read came too late for it. Without one, the group may have a key this device never read. */
function openWhatStayedSealed(rooms: OpenRoom[] | null, openedAtStart: number): void {
  const groupIds = groupsWithSealedRooms(rooms ?? []);
  if (groupIds.size === 0) return;
  if (useKeyStore.getState().openedEpochs === openedAtStart) void requestGroupKeys();
  else for (const groupId of groupIds) void loadOpenRooms(groupId);
}

function startOpenRoomsRead(groupId: string): Promise<OpenRoom[] | null> {
  const state = useAppStore.getState();
  const cached = state.groups[groupId];
  const viewerId = state.me?.id ?? null;
  const readsRooms =
    cached === undefined ||
    isAcceptedMember(cached.members, viewerId);
  if (!readsRooms) return Promise.resolve(null);
  const roomsKey = openRoomsReadKey(groupId);
  const roomsAttempt = beginRead(roomsKey);
  return trackedRead(
    roomsKey,
    roomsAttempt,
    () =>
      rpc(
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenRooms,
      ).then(openListedRooms),
    (rooms) => useAppStore.getState().applyOpenAssignmentRooms(groupId, rooms),
  ).catch((): null => null);
}

export function loadOpenRooms(groupId: string): Promise<void> {
  const inFlight = inFlightOpenRooms.get(groupId);
  if (inFlight) return inFlight;

  const { openedEpochs } = useKeyStore.getState();
  const task = startOpenRoomsRead(groupId).then((rooms) => {
    if (inFlightOpenRooms.get(groupId) === task) inFlightOpenRooms.delete(groupId);
    openWhatStayedSealed(rooms, openedEpochs);
  });
  inFlightOpenRooms.set(groupId, task);
  return task;
}

function runHostedRoomsRead(): Promise<void> {
  const attempt = beginRead(HOSTED_ROOMS_READ_KEY);
  const task: Promise<void> = trackedRead(
    HOSTED_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_hosted_assignment_rooms", {}, decodeHostedRooms).then(openListedSummaries),
    (rooms) => useAppStore.getState().applyHostedAssignmentRooms(rooms),
  )
    .then(
      (): undefined => undefined,
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightHostedRooms === task) inFlightHostedRooms = null;
    });
  inFlightHostedRooms = task;
  return task;
}

export function loadHostedRooms(): Promise<void> {
  const current = inFlightHostedRooms;
  if (current === null) return runHostedRoomsRead();
  if (pendingHostedRooms !== null) return pendingHostedRooms;

  const session = currentSession();
  const followUp = current.then(() => {
    if (pendingHostedRooms === followUp) pendingHostedRooms = null;
    if (!session.isCurrent()) return;
    return runHostedRoomsRead();
  });
  pendingHostedRooms = followUp;
  return followUp;
}

function runMyOpenRoomsRead(): Promise<void> {
  const attempt = beginRead(MY_OPEN_ROOMS_READ_KEY);
  const { openedEpochs } = useKeyStore.getState();
  // A per-group read that starts after the aggregate supersedes it for that
  // group: only groups whose per-group generation is untouched since this
  // read started may be patched by its response.
  const perGroupAtStart = readAttemptsNow();
  const appliesToGroup = (groupId: string): boolean =>
    currentReadAttempt(openRoomsReadKey(groupId)) ===
    perGroupAtStart.get(openRoomsReadKey(groupId));
  const task: Promise<void> = trackedRead(
    MY_OPEN_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_my_open_assignment_rooms", {}, decodeOpenRooms).then(openListedRooms),
    (rooms) =>
      useAppStore.getState().applyAllOpenAssignmentRooms(rooms, appliesToGroup),
  )
    .then(
      (rooms) => openWhatStayedSealed(rooms, openedEpochs),
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightMyOpenRooms === task) inFlightMyOpenRooms = null;
    });
  inFlightMyOpenRooms = task;
  return task;
}

export function loadMyOpenRooms(): Promise<void> {
  const current = inFlightMyOpenRooms;
  if (current === null) return runMyOpenRoomsRead();
  if (pendingMyOpenRooms !== null) return pendingMyOpenRooms;

  const session = currentSession();
  const followUp = current.then(() => {
    if (pendingMyOpenRooms === followUp) pendingMyOpenRooms = null;
    if (!session.isCurrent()) return;
    return runMyOpenRoomsRead();
  });
  pendingMyOpenRooms = followUp;
  return followUp;
}
