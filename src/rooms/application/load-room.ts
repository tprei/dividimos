import { importAeadKey } from "@/keys/infrastructure/encryption";
import { readRoomKey } from "@/rooms/application/read-room-key";
import { type RoomAttempt, useRoomStore } from "@/rooms/application/room-store";
import type { RoomView } from "@/rooms/domain/room";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import {
  forgetRoomMemberToken,
  getRoomKeyBytes,
  getRoomMemberToken,
  readCredentials,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

const topics = new Map<string, string>();

function rememberTransport(view: RoomView): void {
  const topic = view.room.topic;
  if (topic) topics.set(view.room.id, topic);
}

export function publishRoom(view: RoomView, attempt: RoomAttempt, session: Session): boolean {
  const store = useRoomStore.getState();
  if (!session.isCurrent() || !store.isCurrent(view.room.id, attempt)) {
    return false;
  }
  rememberTransport(view);
  return store.install(view, attempt);
}

export function publishRoomChange(view: RoomView, epoch: number): boolean {
  const store = useRoomStore.getState();
  if (store.epoch !== epoch || !store.rooms[view.room.id]) {
    return false;
  }
  rememberTransport(view);
  return store.install(view);
}

export async function openRoomView(roomId: string, wire: SealedRoomView, roomKey: Uint8Array): Promise<RoomView> {
  if (wire.room.id !== roomId) throw new RequestError("invalid_wire");
  return openSealedRoomView(wire, await importAeadKey(roomKey));
}

export async function openRoomWire(roomId: string, wire: SealedRoomView): Promise<RoomView> {
  const roomKey = getRoomKeyBytes(roomId) ?? (await readRoomKey(roomId, wire.role));
  return openRoomView(roomId, wire, roomKey);
}

function errorCode(error: unknown) {
  return error instanceof RequestError ? error.code : "unknown";
}

export function getRoomTopic(roomId: string): string | null {
  return topics.get(roomId) ?? null;
}

export function forgetRoomCredentials(roomId: string): void {
  topics.delete(roomId);
  writeCredentials(roomId, {});
}

export function clearRoomAccess(roomId: string): void {
  try {
    const { inviteToken, inviteKey, roomKey } = readCredentials(roomId);
    forgetRoomCredentials(roomId);
    if (inviteToken) writeCredentials(roomId, { inviteToken, roomKey: inviteKey ?? roomKey });
  } finally {
    useRoomStore.getState().remove(roomId);
  }
}

function forgetAnsweredInvite(roomId: string, memberToken: string | null): void {
  const credentials = readCredentials(roomId);
  if (credentials.inviteToken && (credentials.memberToken ?? null) === memberToken) {
    writeCredentials(roomId, { ...credentials, inviteToken: undefined, inviteKey: undefined });
  }
}

export function forgetRoomTopics(): void {
  topics.clear();
}

export function mayBeLostResponse(error: unknown): boolean {
  return error instanceof RequestError && (error.code === "network" || error.code === "unknown");
}

export function refreshSeat(roomId: string, memberToken: string): Promise<SealedRoomView> {
  return rpc(
    "refresh_assignment_room_member",
    { p_room_id: roomId, p_member_token: memberToken },
    decodeSealedRoomView,
  );
}

async function readRoom(roomId: string, refreshMember: boolean): Promise<RoomView> {
  const store = useRoomStore.getState();
  const attempt = store.beginRead(roomId);
  const session = currentSession();
  try {
    const memberToken = readCredentials(roomId).memberToken ?? null;
    const wire = refreshMember
      ? await refreshSeat(roomId, memberToken ?? "")
      : await rpc(
          "get_assignment_room",
          { p_room_id: roomId, p_member_token: memberToken as string },
          decodeSealedRoomView,
        );
    const view = await openRoomWire(roomId, wire);
    forgetAnsweredInvite(roomId, memberToken);
    if (refreshMember && view.role === "host" && getRoomMemberToken(roomId) === memberToken) {
      forgetRoomMemberToken(roomId);
    }
    publishRoom(view, attempt, session);
    return view;
  } catch (error) {
    session.assertCurrent();
    if (error instanceof RequestError && error.code === "invalid_token") {
      clearRoomAccess(roomId);
    } else {
      useRoomStore.getState().fail(roomId, errorCode(error), attempt);
    }
    throw error;
  }
}

export function loadRoom(roomId: string): Promise<RoomView> {
  return readRoom(roomId, false);
}

export function loadRoomAsMember(roomId: string): Promise<RoomView> {
  if (!readCredentials(roomId).memberToken) {
    return Promise.reject(new RequestError("invalid_token"));
  }

  return readRoom(roomId, true);
}
