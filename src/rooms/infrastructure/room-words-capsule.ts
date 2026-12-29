import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { pbkdf2Sha256 } from "@/keys/infrastructure/hash";
import { parseRoomQrCode, type RoomQrResult } from "@/rooms/domain/room-link";
import { type RoomWords, roomWordsCode } from "@/rooms/domain/room-words";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const CAPSULE_LABEL = "room-words";
const SALT = "dividimos/room-words/v1";
// Slows down whoever tries every pair. There are few enough to try them all, so the row is deleted with its room.
const ITERATIONS = 100_000;
const LOOKUP_LENGTH = 32;
const KEY_LENGTH = 32;

export interface SealedRoomWords {
  lookup: Uint8Array;
  inviteCt: Uint8Array;
}

export interface RoomWordsKey {
  /** What the server files the room under. It cannot be turned back into the key. */
  lookup: Uint8Array;
  key: CryptoKey;
}

export async function deriveRoomWordsKey(words: RoomWords): Promise<RoomWordsKey> {
  const stretched = await pbkdf2Sha256({
    secret: utf8(roomWordsCode(words)),
    salt: utf8(SALT),
    iterations: ITERATIONS,
    length: LOOKUP_LENGTH + KEY_LENGTH,
  });
  return {
    lookup: stretched.slice(0, LOOKUP_LENGTH),
    key: await importAeadKey(stretched.slice(LOOKUP_LENGTH)),
  };
}

export async function sealRoomInvite(words: RoomWords, roomId: string, fragment: string): Promise<SealedRoomWords> {
  const { lookup, key } = await deriveRoomWordsKey(words);
  const inviteCt = await aeadSeal(key, utf8(`/room/${roomId}#${fragment}`), encodeFields(CAPSULE_LABEL, [lookup]));
  return { lookup, inviteCt };
}

export async function openRoomInvite({ lookup, key }: RoomWordsKey, inviteCt: Uint8Array): Promise<RoomQrResult> {
  const invite = parseRoomQrCode(fromUtf8(await aeadOpen(key, inviteCt, encodeFields(CAPSULE_LABEL, [lookup]))));
  if (invite === null) throw new CryptoError("malformed", "room words do not hold an invite link");
  return invite;
}
