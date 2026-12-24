import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { encodeFields, fromBase64Url, toBase64Url } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { keyringPayloadBytes, parseKeyringPayload, type KeyringEpochKey } from "@/keys/infrastructure/labels";

const OWNER_LABEL = "room-owner-key";
const GROUP_LABEL = "room-group-key";
const GUEST_KEYRING_LABEL = "room-guest-keyring";
const ROOM_KEY_LENGTH = 32;
const EPOCH_KEY_LENGTH = 32;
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

/**
 * Every epoch key of the finalized group, sealed under the room key for the
 * attendees the room turned into guests. The AAD names the group's current
 * epoch when the host sealed it, so the capsule never opens as current after
 * a rotation.
 */
export function roomGuestKeyringAad(roomId: string, groupId: string, epoch: number): Uint8Array {
  requireEpoch(epoch);
  return encodeFields(GUEST_KEYRING_LABEL, [roomId, groupId, epoch]);
}

export async function sealRoomGuestKeyring(input: {
  roomId: string;
  groupId: string;
  roomKey: Uint8Array;
  epochs: readonly KeyringEpochKey[];
}): Promise<Uint8Array> {
  const currentEpoch = requireEpochsFromOne(input.epochs);
  return aeadSeal(
    await importAeadKey(requireRoomKey(input.roomKey)),
    keyringPayloadBytes(input.groupId, input.epochs),
    roomGuestKeyringAad(input.roomId, input.groupId, currentEpoch),
  );
}

export async function openRoomGuestKeyring(input: {
  roomId: string;
  groupId: string;
  epoch: number;
  roomKey: Uint8Array;
  ct: Uint8Array;
}): Promise<KeyringEpochKey[]> {
  const payload = parseKeyringPayload(await aeadOpen(
    await importAeadKey(requireRoomKey(input.roomKey)),
    input.ct,
    roomGuestKeyringAad(input.roomId, input.groupId, input.epoch),
  ));
  if (payload.groupId !== input.groupId) throw new CryptoError("malformed", "room guest keyring names another group");
  if (requireEpochsFromOne(payload.epochs) !== input.epoch) {
    throw new CryptoError("malformed", "room guest keyring does not end at the epoch it was sealed for");
  }
  return payload.epochs;
}

function requireEpochsFromOne(epochs: readonly KeyringEpochKey[]): number {
  if (epochs.length === 0 || epochs.some((entry, index) =>
    entry.epoch !== index + 1 || entry.key.length !== EPOCH_KEY_LENGTH)) {
    throw new CryptoError("malformed", "room guest keyring epochs must run from 1 with 32-byte keys");
  }
  return epochs.length;
}

function requireRoomKey(roomKey: Uint8Array): Uint8Array {
  if (roomKey.length !== ROOM_KEY_LENGTH) {
    throw new CryptoError("malformed", "room key is not 32 bytes");
  }
  return roomKey;
}

function requireEpoch(epoch: number): void {
  if (!Number.isInteger(epoch) || epoch < 1) throw new CryptoError("malformed", "epoch is not a positive integer");
}
