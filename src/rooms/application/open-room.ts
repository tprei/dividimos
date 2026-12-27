import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { generateSymmetricKeyBytes } from "@/keys/infrastructure/encryption";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { notify } from "@/notifications/application/announce-event";
import { clearRoomAccess, loadRoom, openRoomView, publishRoom } from "@/rooms/application/load-room";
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
import { isUnknownOutcome, RequestError } from "@/shared/kernel/request-error";

type RequestedRoom = {
  session: Session;
  content: string;
  roomId: string;
  roomKey: Uint8Array;
  joinToken: string;
};

let unansweredRoom: RequestedRoom | null = null;

export async function announceRoom(roomId: string, groupId: string): Promise<void> {
  const result = await rpc("announce_assignment_room", { p_room_id: roomId }, decodeAnnounceRoomResult);
  notify(result.eventId, { groupId, kind: "assignment_room_opened" });
}

function announceRoomToGroup(input: CreateRoomInput, view: RoomView): void {
  if (input.groupTarget.kind !== "existing") return;
  void announceRoom(view.room.id, input.groupTarget.groupId).catch(() => undefined);
}

function contentOf({ participants, ...bill }: CreateRoomInput): string {
  return JSON.stringify([bill, participants.map(({ displayName, userId }) => [displayName, userId])]);
}

function roomToAskForAgain(content: string, session: Session): RequestedRoom | null {
  const held = unansweredRoom;
  return held !== null && held.session === session && held.content === content ? held : null;
}

function requestedRoom(content: string, session: Session): RequestedRoom {
  const roomKey = generateSymmetricKeyBytes();
  const roomId = randomUuid();
  const joinToken = randomToken("armj1");
  writeCredentials(roomId, { joinToken });
  return { session, content, roomId, roomKey, joinToken };
}

async function loadUnfinishedRoom(roomId: string): Promise<RoomView | null> {
  try {
    const view = await loadRoom(roomId);
    return view.room.status === "finalized" ? null : view;
  } catch (error) {
    const isGone = error instanceof RequestError && (error.code === "not_a_member" || error.code === "room_cancelled");
    if (isGone) return null;
    throw error;
  }
}

export async function createRoom(input: CreateRoomInput): Promise<RoomView> {
  const session = currentSession();
  await ensureSessionAccountKeys();
  session.assertCurrent();
  const account = roomAccount();
  const content = contentOf(input);
  const askedBefore = roomToAskForAgain(content, session);
  const room = askedBefore ?? requestedRoom(content, session);
  const attempt = useRoomStore.getState().beginRead(room.roomId);
  try {
    const view = await sendNewRoom({ input, account, room });
    session.assertCurrent();
    unansweredRoom = null;
    publishRoom(view, attempt, session);
    announceRoomToGroup(input, view);
    return view;
  } catch (error) {
    session.assertCurrent();
    const isLost = isUnknownOutcome(error);
    const isRepeat = askedBefore !== null && error instanceof RequestError && error.code === "invalid_argument";
    if (!isLost && !isRepeat) {
      if (askedBefore === null) clearRoomAccess(room.roomId);
      throw error;
    }
    unansweredRoom = room;
    const stored = await loadUnfinishedRoom(room.roomId);
    if (stored === null && isLost) throw error;
    unansweredRoom = null;
    if (stored === null) return createRoom(input);
    announceRoomToGroup(input, stored);
    return stored;
  }
}

async function sendNewRoom({ input, account, room }: {
  input: CreateRoomInput;
  account: UnlockedAccount;
  room: RequestedRoom;
}): Promise<RoomView> {
  const { roomId, roomKey, joinToken, session } = room;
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
