import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { generateSymmetricKeyBytes } from "@/keys/infrastructure/encryption";
import { notify } from "@/notifications/application/announce-event";
import { clearRoomAccess, loadRoom, mayBeLostResponse, openRoomView, publishRoom } from "@/rooms/application/load-room";
import { roomAccount } from "@/rooms/application/read-room-key";
import { useRoomStore } from "@/rooms/application/room-store";
import type { CreateRoomInput, RoomView } from "@/rooms/domain/room";
import { randomToken, randomUuid, rememberRoomKey, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealRoomGroupKey, sealRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { keyedRoomArgs, sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";

export async function announceRoom(roomId: string, groupId: string): Promise<void> {
  const result = await rpc("announce_assignment_room", { p_room_id: roomId }, decodeAnnounceRoomResult);
  notify(result.eventId, { groupId, kind: "assignment_room_opened" });
}

function announceRoomToGroup(input: CreateRoomInput, view: RoomView): void {
  if (input.groupTarget.kind !== "existing") return;
  void announceRoom(view.room.id, input.groupTarget.groupId).catch(() => undefined);
}

export async function createRoom(input: CreateRoomInput): Promise<RoomView> {
  const session = currentSession();
  await ensureSessionAccountKeys();
  session.assertCurrent();
  const account = roomAccount();
  const roomKey = generateSymmetricKeyBytes();
  const roomId = randomUuid();
  const joinToken = randomToken("armj1");
  writeCredentials(roomId, { joinToken });
  const attempt = useRoomStore.getState().beginRead(roomId);
  try {
    const view = await sendNewRoom({ input, account, roomId, roomKey, joinToken, session });
    session.assertCurrent();
    publishRoom(view, attempt, session);
    announceRoomToGroup(input, view);
    return view;
  } catch (error) {
    session.assertCurrent();
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(roomId).catch(() => null);
      if (recovered) {
        announceRoomToGroup(input, recovered);
        return recovered;
      }
      throw error;
    }
    clearRoomAccess(roomId);
    throw error;
  }
}

async function sendNewRoom({ input, account, roomId, roomKey, joinToken, session }: {
  input: CreateRoomInput;
  account: ReturnType<typeof roomAccount>;
  roomId: string;
  roomKey: Uint8Array;
  joinToken: string;
  session: Session;
}): Promise<RoomView> {
  const ownerKeyCt = await sealRoomOwnerKey({
    roomId, hostUserId: account.userId, roomKey, ownerKey: account.selfDataKey,
  });
  const groupId = input.groupTarget.kind === "existing" ? input.groupTarget.groupId : null;
  const draft = await sealCreateRoomDraft(input, roomId, roomKey);
  const send = async () => {
    let groupRoomKey = null;
    if (groupId) {
      const { epoch, key } = await currentEpochKey(groupId);
      groupRoomKey = { epoch, ct: await sealRoomGroupKey({ roomId, groupId, epoch, roomKey, epochKey: key }) };
    }
    session.assertCurrent();
    rememberRoomKey(roomId, roomKey);
    const wire = await rpc(
      "create_assignment_room",
      keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupRoomKey, draft }),
      decodeSealedRoomView,
    );
    return openRoomView(roomId, wire, roomKey);
  };
  return groupId ? withCurrentEpoch(groupId, send) : send();
}
