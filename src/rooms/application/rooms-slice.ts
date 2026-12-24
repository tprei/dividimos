import type { AssignmentRoomExpenseMetadata } from "@/lib/ledger/decode-assignment-room";
import type {
  AssignmentRoomAccess,
  AssignmentRoomAccessEntry,
  AssignmentRoomSummary,
  OpenAssignmentRoom,
} from "@/types/assignment-room";

export interface RoomsState {
  assignmentRoomsByExpenseId: Record<string, AssignmentRoomExpenseMetadata>;
  openAssignmentRoomsByGroupId: Record<string, OpenAssignmentRoom[]>;
  /** Open and in-review rooms the signed-in account hosts, newest first. */
  hostedAssignmentRooms: AssignmentRoomSummary[];
  assignmentRoomSummaries: Record<string, AssignmentRoomSummary>;
  assignmentRoomAccess: Record<string, AssignmentRoomAccess>;
}

export const initialRooms: RoomsState = {
  assignmentRoomsByExpenseId: {},
  openAssignmentRoomsByGroupId: {},
  hostedAssignmentRooms: [],
  assignmentRoomSummaries: {},
  assignmentRoomAccess: {},
};

type RoomLists = Omit<RoomsState, "assignmentRoomsByExpenseId">;

function isHostedStatus(status: AssignmentRoomSummary["status"]): boolean {
  return status === "open" || status === "closed";
}

function patchHostedRoom(rooms: AssignmentRoomSummary[], summary: AssignmentRoomSummary): AssignmentRoomSummary[] {
  const listed = rooms.find((room) => room.id === summary.id);
  if (listed === undefined || summary.revision < listed.revision) return rooms;
  if (!isHostedStatus(summary.status)) return rooms.filter((room) => room.id !== summary.id);
  return rooms.map((room) => (room.id === summary.id ? summary : room));
}

function copyOfLists(state: RoomsState): RoomLists {
  return {
    hostedAssignmentRooms: state.hostedAssignmentRooms,
    assignmentRoomSummaries: { ...state.assignmentRoomSummaries },
    assignmentRoomAccess: { ...state.assignmentRoomAccess },
    openAssignmentRoomsByGroupId: { ...state.openAssignmentRoomsByGroupId },
  };
}

/**
 * The single merge rule for one group's open-rooms list: a revision at least as new wins
 * the summary cache, a fresher summary patches the hosted card, a cached
 * higher revision keeps its body while adopting the response's `joined`,
 * only open rooms are listed, and `joined` feeds the access map. Mutates the
 * caller's working copies; an unchanged empty list keeps its reference.
 */
function mergeOpenRooms(working: RoomLists, groupId: string, rooms: OpenAssignmentRoom[]): void {
  for (const room of rooms) {
    const cached = working.assignmentRoomSummaries[room.id];
    if (cached === undefined || room.revision >= cached.revision) {
      working.assignmentRoomSummaries[room.id] = room;
    }
  }
  for (const room of rooms) {
    working.hostedAssignmentRooms = patchHostedRoom(working.hostedAssignmentRooms, room);
  }
  const list = rooms
    .map((room) => {
      const cached = working.assignmentRoomSummaries[room.id];
      return cached !== undefined && cached.revision > room.revision ? { ...cached, joined: room.joined } : room;
    })
    .filter((room) => room.status === "open");
  const existing = working.openAssignmentRoomsByGroupId[groupId];
  if (list.length === 0 && existing !== undefined && existing.length === 0) return;
  for (const room of list) {
    if (room.joined) working.assignmentRoomAccess[room.id] = "joined";
  }
  working.openAssignmentRoomsByGroupId[groupId] = list;
}

export function withOpenRooms(state: RoomsState, groupId: string, rooms: OpenAssignmentRoom[]): RoomLists {
  const working = copyOfLists(state);
  mergeOpenRooms(working, groupId, rooms);
  return working;
}

/**
 * Applies the rooms of every group at once. The server already filtered
 * membership, so a group the store has not published yet (bootstrap still in
 * flight) keeps its list. A group the response omits has no open rooms, but
 * only the lists of `acceptedGroupIds` may be cleared.
 */
export function withAllOpenRooms(
  state: RoomsState,
  rooms: OpenAssignmentRoom[],
  acceptedGroupIds: readonly string[],
  appliesToGroup: (groupId: string) => boolean,
): Partial<RoomLists> {
  const roomsByGroupId: Record<string, OpenAssignmentRoom[]> = {};
  for (const room of rooms) {
    if (room.groupId === null) continue;
    const known = roomsByGroupId[room.groupId];
    if (known === undefined) roomsByGroupId[room.groupId] = [room];
    else known.push(room);
  }

  const emptied = acceptedGroupIds.filter((groupId) => roomsByGroupId[groupId] === undefined);
  const changed = [...Object.keys(roomsByGroupId), ...emptied].filter(appliesToGroup);
  if (changed.length === 0) return {};
  const working = copyOfLists(state);
  for (const groupId of changed) mergeOpenRooms(working, groupId, roomsByGroupId[groupId] ?? []);
  return working;
}

export function withHostedRooms(state: RoomsState, rooms: AssignmentRoomSummary[]): Partial<RoomLists> {
  return {
    hostedAssignmentRooms: rooms
      .map((room) => {
        const cached = room.groupId === null ? undefined : state.assignmentRoomSummaries[room.id];
        return cached !== undefined && cached.revision > room.revision ? cached : room;
      })
      .filter((room) => isHostedStatus(room.status)),
  };
}

export function withRoomSummaries(
  state: RoomsState,
  summaries: AssignmentRoomSummary[],
  viewerId: string | null,
): Partial<RoomLists> {
  const assignmentRoomSummaries = { ...state.assignmentRoomSummaries };
  let openAssignmentRoomsByGroupId = state.openAssignmentRoomsByGroupId;
  let hostedAssignmentRooms = state.hostedAssignmentRooms;
  for (const summary of summaries) {
    hostedAssignmentRooms = patchHostedRoom(hostedAssignmentRooms, summary);
    const cached = assignmentRoomSummaries[summary.id];
    if (cached !== undefined && summary.revision < cached.revision) continue;
    assignmentRoomSummaries[summary.id] = summary;
    if (summary.groupId === null) continue;
    const listed = openAssignmentRoomsByGroupId[summary.groupId];
    if (listed === undefined || !listed.some((room) => room.id === summary.id)) continue;
    openAssignmentRoomsByGroupId = {
      ...openAssignmentRoomsByGroupId,
      [summary.groupId]: relistRoom(listed, summary, viewerId),
    };
  }
  return { assignmentRoomSummaries, openAssignmentRoomsByGroupId, hostedAssignmentRooms };
}

function relistRoom(
  listed: OpenAssignmentRoom[],
  summary: AssignmentRoomSummary,
  viewerId: string | null,
): OpenAssignmentRoom[] {
  if (summary.status !== "open") return listed.filter((room) => room.id !== summary.id);
  const selfClaimed =
    viewerId !== null &&
    summary.locked === false &&
    summary.claimers.some((claimer) => claimer.userId === viewerId);
  return listed.map((room) =>
    room.id === summary.id ? { ...summary, joined: room.joined || selfClaimed } : room,
  );
}

export function withRoomAccess(state: RoomsState, entries: AssignmentRoomAccessEntry[]): Partial<RoomLists> {
  const assignmentRoomAccess = { ...state.assignmentRoomAccess };
  for (const { roomId, access } of entries) {
    if (access === "none") delete assignmentRoomAccess[roomId];
    else assignmentRoomAccess[roomId] = access;
  }
  return { assignmentRoomAccess };
}

export function withRoomJoined(state: RoomsState, groupId: string, roomId: string): Partial<RoomLists> {
  const assignmentRoomAccess: Record<string, AssignmentRoomAccess> = {
    ...state.assignmentRoomAccess,
    [roomId]: "joined",
  };
  const rooms = state.openAssignmentRoomsByGroupId[groupId];
  if (rooms === undefined) return { assignmentRoomAccess };
  return {
    assignmentRoomAccess,
    openAssignmentRoomsByGroupId: {
      ...state.openAssignmentRoomsByGroupId,
      [groupId]: rooms.map((room) => (room.id === roomId ? { ...room, joined: true } : room)),
    },
  };
}

export function withExpenseRoom(
  state: RoomsState,
  expenseId: string,
  room: AssignmentRoomExpenseMetadata | null,
): Pick<RoomsState, "assignmentRoomsByExpenseId"> {
  const assignmentRoomsByExpenseId = { ...state.assignmentRoomsByExpenseId };
  if (room === null) delete assignmentRoomsByExpenseId[expenseId];
  else assignmentRoomsByExpenseId[expenseId] = room;
  return { assignmentRoomsByExpenseId };
}

export function roomsWithoutGroup(
  state: RoomsState,
  groupId: string,
  keepsExpense: (expenseId: string) => boolean,
): Omit<RoomsState, "hostedAssignmentRooms"> {
  const openAssignmentRoomsByGroupId = { ...state.openAssignmentRoomsByGroupId };
  delete openAssignmentRoomsByGroupId[groupId];
  const kept = Object.entries(state.assignmentRoomSummaries).filter(([, summary]) => summary.groupId !== groupId);
  return {
    assignmentRoomsByExpenseId: Object.fromEntries(
      Object.entries(state.assignmentRoomsByExpenseId).filter(([expenseId]) => keepsExpense(expenseId)),
    ),
    openAssignmentRoomsByGroupId,
    assignmentRoomSummaries: Object.fromEntries(kept),
    assignmentRoomAccess: Object.fromEntries(
      kept.flatMap(([id]) => {
        const access = state.assignmentRoomAccess[id];
        return access === undefined ? [] : [[id, access]];
      }),
    ),
  };
}
