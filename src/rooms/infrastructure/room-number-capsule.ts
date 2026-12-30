import * as z from "zod/mini";
import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { pbkdf2Sha256 } from "@/keys/infrastructure/hash";
import { parseRoomQrCode } from "@/rooms/domain/room-link";
import type { RoomBillName } from "@/rooms/domain/room-number";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const CAPSULE_LABEL = "room-number";
const SALT = "dividimos/room-number/v1";
// Slows down whoever tries every number. There are few enough to try them all, so they last minutes.
const ITERATIONS = 100_000;
const LOOKUP_LENGTH = 32;
const KEY_LENGTH = 32;
const MAX_NAME_LENGTH = 80;

const SealedInvite = z.strictObject({ link: z.string(), title: z.string(), host: z.string() });

export interface RoomNumberKey {
  /** What the server files the room under. It cannot be turned back into the key. */
  lookup: Uint8Array;
  key: CryptoKey;
}

export interface RoomInvite extends RoomBillName {
  roomId: string;
  url: string;
}

export async function deriveRoomNumberKey(digits: string): Promise<RoomNumberKey> {
  const stretched = await pbkdf2Sha256({
    secret: utf8(digits),
    salt: utf8(SALT),
    iterations: ITERATIONS,
    length: LOOKUP_LENGTH + KEY_LENGTH,
  });
  return {
    lookup: stretched.slice(0, LOOKUP_LENGTH),
    key: await importAeadKey(stretched.slice(LOOKUP_LENGTH)),
  };
}

function shortened(name: string): string {
  return Array.from(name).slice(0, MAX_NAME_LENGTH).join("");
}

export async function sealRoomInvite(
  { lookup, key }: RoomNumberKey,
  { roomId, fragment, title, host }: { roomId: string; fragment: string } & RoomBillName,
): Promise<Uint8Array> {
  const invite = { link: `/room/${roomId}#${fragment}`, title: shortened(title), host: shortened(host) };
  return aeadSeal(key, utf8(JSON.stringify(invite)), encodeFields(CAPSULE_LABEL, [lookup]));
}

export async function openRoomInvite({ lookup, key }: RoomNumberKey, inviteCt: Uint8Array): Promise<RoomInvite> {
  const opened = fromUtf8(await aeadOpen(key, inviteCt, encodeFields(CAPSULE_LABEL, [lookup])));
  const invite = SealedInvite.safeParse(JSON.parse(opened));
  const link = invite.success ? parseRoomQrCode(invite.data.link) : null;
  if (!invite.success || link === null) throw new CryptoError("malformed", "room number does not hold an invite");
  return { roomId: link.roomId, url: link.url, title: invite.data.title, host: invite.data.host };
}
