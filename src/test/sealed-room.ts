import type { CreateRoomInput, RoomClaim, RoomItem, RoomSnapshot } from "@/rooms/domain/room";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { toPgBytea } from "@/shared/kernel/bytes";
import { roomHeader, roomLine } from "@/test/room-domain-fixtures";

interface SealedBill {
  roomId: string;
  roomKey: Uint8Array;
  title: string;
  occurredOn: string;
  serviceFeeBasisPoints?: number;
  groupTarget?: CreateRoomInput["groupTarget"];
  items: readonly { description: string; cents: number; splitMode?: RoomItem["splitMode"] }[];
  people: readonly { id: string; displayName: string; userId: string | null }[];
}

export interface SealedSeat {
  id: string;
  userId: string | null;
  personCt: string;
  removed?: boolean;
}

interface WireRoomState {
  revision: number;
  status?: RoomSnapshot["status"];
  itemRevision?: number;
  topic?: string | null;
  claims?: readonly RoomClaim[];
  people?: readonly SealedSeat[];
}

/** A room sealed the way the app seals it, answered as the server would. */
export async function sealRoom({
  roomId,
  roomKey,
  title,
  occurredOn,
  serviceFeeBasisPoints = 0,
  groupTarget = { kind: "new", name: title },
  items,
  people,
}: SealedBill) {
  const lines = items.map(({ description, cents, splitMode = "shared" }) =>
    roomLine(description, cents, { splitMode }),
  );
  const draft = await sealCreateRoomDraft(
    {
      groupTarget,
      header: roomHeader(title, { occurredOn, serviceFeeBasisPoints }),
      items: lines,
      participants: [...people],
    },
    roomId,
    roomKey,
  );
  const seats: SealedSeat[] = people.map(({ id, userId }, index) => ({
    id,
    userId,
    personCt: toPgBytea(draft.people[index].ct),
  }));

  function roomSeenBy(selfId: string, state: WireRoomState) {
    return {
      id: roomId,
      revision: state.revision,
      status: state.status ?? "open",
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: selfId,
      items: draft.items.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        revision: state.itemRevision ?? 1,
        quantityMilliunits: lines[ordinal].quantityMilliunits,
        ct: toPgBytea(ct),
        splitMode: lines[ordinal].splitMode,
      })),
      participants: (state.people ?? seats).map(({ id, userId, personCt, removed = false }, ordinal) => ({
        id,
        ordinal,
        isGuest: userId === null,
        removed,
        erased: false,
        done: false,
        personCt,
      })),
      claims: state.claims ?? [],
      topic: state.topic === undefined ? `assignment:${roomId}:one` : state.topic,
    };
  }

  return {
    itemIds: draft.items.map(({ id }) => id),
    people: seats,
    hostView: (hostId: string, state: WireRoomState) => ({
      role: "host",
      room: roomSeenBy(hostId, state),
      groupTarget: groupTarget.kind === "new" ? { kind: "new" } : groupTarget,
      participantRefs: (state.people ?? seats).map(({ id, userId }) => ({
        participantId: id,
        kind: userId === null ? "guest" : "user",
        id: userId,
      })),
    }),
    memberView: (selfId: string, state: WireRoomState) => ({
      role: "participant",
      room: roomSeenBy(selfId, state),
    }),
  };
}
