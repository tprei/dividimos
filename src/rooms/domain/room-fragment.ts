import { toBase64Url, fromBase64Url } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const ROOM_KEY_LENGTH = 32;
const JOIN_TOKEN = /^armj1_[A-Za-z0-9_-]{43}$/;

export function roomLinkFragment(joinToken: string, roomKey: Uint8Array): string {
  if (!JOIN_TOKEN.test(joinToken)) throw new CryptoError("malformed", "join token is not an armj1 token");
  requireRoomKey(roomKey);
  return `${joinToken}~${toBase64Url(roomKey)}`;
}

export function parseRoomLinkFragment(fragment: string): { joinToken: string; roomKey: Uint8Array } {
  const separator = fragment.indexOf("~");
  if (separator === -1) throw new CryptoError("malformed", "room link fragment carries no room key");
  const joinToken = fragment.slice(0, separator);
  if (!JOIN_TOKEN.test(joinToken)) throw new CryptoError("malformed", "room link fragment has no armj1 token");
  return { joinToken, roomKey: requireRoomKey(fromBase64Url(fragment.slice(separator + 1))) };
}

export function requireRoomKey(roomKey: Uint8Array): Uint8Array {
  if (roomKey.length !== ROOM_KEY_LENGTH) {
    throw new CryptoError("malformed", "room key is not 32 bytes");
  }
  return roomKey;
}
