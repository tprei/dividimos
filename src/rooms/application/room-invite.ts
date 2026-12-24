import { roomLinkFragment } from "@/rooms/domain/room-fragment";
import { roomPath, readRoomFragment } from "@/rooms/domain/room-link";
import { roomInviteToken, localJoinToken, getRoomKeyBytes } from "@/rooms/infrastructure/room-credentials";

export function captureRoomLink(roomId: string): string | null {
  const { pathname, search, hash } = window.location;
  if (roomPath(pathname) !== `/room/${roomId}`) return null;
  const invite = readRoomFragment(roomId, hash);
  if (hash.startsWith("#armj1_") && hash.includes("~")) {
    window.history.replaceState(window.history.state, "", pathname + search);
  }
  return roomInviteToken(roomId, invite ?? undefined);
}

export function getRoomJoinToken(roomId: string): string | null {
  const token = localJoinToken(roomId);
  const key = getRoomKeyBytes(roomId);
  return token && key ? roomLinkFragment(token, key) : null;
}
