import { importAeadKey } from "@/keys/infrastructure/encryption";
import { loadRoom } from "@/rooms/application/load-room";
import { readRoomKey } from "@/rooms/application/read-room-key";
import type { RoomCompletion } from "@/rooms/domain/room";
import { withErasedParticipants } from "@/rooms/domain/room-bill";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { getRoomMemberToken } from "@/rooms/infrastructure/room-credentials";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

export function readCompletion(roomId: string) {
  return rpc(
    "get_assignment_room_ledger_completion",
    {
      p_room_id: roomId,
      p_completion_version: 2,
      p_member_token: getRoomMemberToken(roomId) ?? undefined,
    },
    decodeRoomLedgerCompletion,
  );
}

export async function loadRoomCompletion(roomId: string): Promise<RoomCompletion> {
  const session = currentSession();
  const [wire, view] = await Promise.all([readCompletion(roomId), loadRoom(roomId)]);
  if (wire.roomId !== roomId || view.room.id !== roomId) throw new RequestError("invalid_wire");
  const { bill, participantIndexes } = await openRoomBill({
    roomId,
    key: await importAeadKey(await readRoomKey(roomId, view.role)),
    versionNo: wire.versionNo,
    lifecycle: wire.lifecycle,
    ct: fromPgBytea(wire.billCt),
  });
  session.assertCurrent();
  return {
    roomId,
    bill: withErasedParticipants({ bill, participantIndexes, roomParticipants: view.room.participants }),
    action: wire.action,
    guestBills: wire.guestBills,
    seats: participantIndexes,
    selfParticipantIndex:
      participantIndexes.find(({ roomParticipantId }) => roomParticipantId === view.room.selfParticipantId)?.index ??
      null,
  };
}
