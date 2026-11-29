import { aeadOpen, aeadSeal } from "./aead";
import { encodeFields, fromBase64Url, toBase64Url } from "./bytes";
import { E2eeError } from "./errors";

const OWNER_LABEL = "room-owner-key";
const GROUP_LABEL = "room-group-key";
const ROOM_KEY_LENGTH = 32;
const JOIN_TOKEN = /^armj1_[A-Za-z0-9_-]{43}$/;

/**
 * The room key travels wrapped twice: under the host's self-data key (owner
 * wrap, readable from any approved device) and under the target group's
 * current epoch key (group wrap, readable by accepted members). Room links
 * carry the raw key itself in the URL fragment for anonymous journeys.
 */
export function roomOwnerKeyAad(roomId: string, hostUserId: string): Uint8Array {
  return encodeFields(OWNER_LABEL, [roomId, hostUserId]);
}

export function roomGroupKeyAad(roomId: string, groupId: string, epoch: number): Uint8Array {
  requireEpoch(epoch);
  return encodeFields(GROUP_LABEL, [roomId, groupId, epoch]);
}

export async function sealRoomOwnerKey(input: {
  roomId: string;
  hostUserId: string;
  roomKey: Uint8Array;
  ownerKey: CryptoKey;
}): Promise<Uint8Array> {
  requireRoomKey(input.roomKey);
  return aeadSeal(input.ownerKey, input.roomKey, roomOwnerKeyAad(input.roomId, input.hostUserId));
}

export async function openRoomOwnerKey(input: {
  roomId: string;
  hostUserId: string;
  ownerKey: CryptoKey;
  ct: Uint8Array;
}): Promise<Uint8Array> {
  return requireRoomKey(
    await aeadOpen(input.ownerKey, input.ct, roomOwnerKeyAad(input.roomId, input.hostUserId)),
  );
}

export async function sealRoomGroupKey(input: {
  roomId: string;
  groupId: string;
  epoch: number;
  roomKey: Uint8Array;
  epochKey: CryptoKey;
}): Promise<Uint8Array> {
  requireRoomKey(input.roomKey);
  return aeadSeal(input.epochKey, input.roomKey, roomGroupKeyAad(input.roomId, input.groupId, input.epoch));
}

export async function openRoomGroupKey(input: {
  roomId: string;
  groupId: string;
  epoch: number;
  epochKey: CryptoKey;
  ct: Uint8Array;
}): Promise<Uint8Array> {
  return requireRoomKey(
    await aeadOpen(input.epochKey, input.ct, roomGroupKeyAad(input.roomId, input.groupId, input.epoch)),
  );
}

export function roomLinkFragment(joinToken: string, roomKey: Uint8Array): string {
  if (!JOIN_TOKEN.test(joinToken)) throw new E2eeError("malformed", "join token is not an armj1 token");
  requireRoomKey(roomKey);
  return `${joinToken}~${toBase64Url(roomKey)}`;
}

export function parseRoomLinkFragment(fragment: string): { joinToken: string; roomKey: Uint8Array } {
  const separator = fragment.indexOf("~");
  if (separator === -1) throw new E2eeError("malformed", "room link fragment carries no room key");
  const joinToken = fragment.slice(0, separator);
  if (!JOIN_TOKEN.test(joinToken)) throw new E2eeError("malformed", "room link fragment has no armj1 token");
  return { joinToken, roomKey: requireRoomKey(fromBase64Url(fragment.slice(separator + 1))) };
}

function requireRoomKey(roomKey: Uint8Array): Uint8Array {
  if (roomKey.length !== ROOM_KEY_LENGTH) {
    throw new E2eeError("malformed", "room key is not 32 bytes");
  }
  return roomKey;
}

function requireEpoch(epoch: number): void {
  if (!Number.isInteger(epoch) || epoch < 1) throw new E2eeError("malformed", "epoch is not a positive integer");
}
