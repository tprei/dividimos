import { aeadOpen, aeadSeal } from "@/lib/e2ee/aead";
import { encodeFields, fromBase64Url, fromUtf8, toBase64Url, utf8 } from "@/lib/e2ee/bytes";
import { E2eeError } from "@/lib/e2ee/errors";
import { assertCanonicalGroupName } from "@/lib/e2ee/group-name";

export type GroupAvatarEmoji = "🏠" | "🍻" | "🍕" | "🏖️" | "✈️" | "⚽" | "🎉" | "🐱";

export type GroupProfileV1 = {
  v: 1;
  name: string;
  avatar: { kind: "initials" } | { kind: "emoji"; emoji: GroupAvatarEmoji } | { kind: "photo"; photoId: string };
};

export type GroupProfileWire = { epoch: number; revision: number; ct: string };

export type InviteProfileV1 = {
  v: 1;
  name: string;
  avatar: { kind: "initials" } | { kind: "emoji"; emoji: GroupAvatarEmoji } | { kind: "photo"; jpeg: string };
};

type GroupScope = { groupId: string; epoch: number; revision: number };
type PhotoScope = { groupId: string; epoch: number; photoId: string };
type InviteScope = { groupId: string; profileEpoch: number; profileRevision: number };

const AEAD_OVERHEAD_BYTES = 28;
const MAX_INT4 = 2147483647;
const JPEG_SIGNATURE_BYTES = 3;
export const GROUP_PROFILE_CT_MAX_BYTES = 1024;
export const GROUP_PHOTO_MAX_BYTES = 128 * 1024;
export const GROUP_PHOTO_CT_MAX_BYTES = GROUP_PHOTO_MAX_BYTES + AEAD_OVERHEAD_BYTES;
export const INVITE_PROFILE_CT_MAX_BYTES = 180 * 1024;
const GROUP_AVATAR_EMOJIS: readonly GroupAvatarEmoji[] = ["🏠", "🍻", "🍕", "🏖️", "✈️", "⚽", "🎉", "🐱"];
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROFILE_KEYS = ["v", "name", "avatar"];

function isGroupAvatarEmoji(value: string): value is GroupAvatarEmoji {
  return GROUP_AVATAR_EMOJIS.some((emoji) => emoji === value);
}

function assertCanonicalUuid(value: string, description: string): void {
  if (!CANONICAL_UUID.test(value)) throw new E2eeError("malformed", `${description} must be a canonical lowercase uuid`);
}

function assertCounter(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_INT4) throw new E2eeError("malformed", `${field} must be a positive int4 counter`);
}

function assertJpeg(bytes: Uint8Array, description: string): void {
  if (bytes.length < JPEG_SIGNATURE_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new E2eeError("malformed", `${description} is not JPEG`);
  }
}

function assertInviteJpeg(jpeg: string): void {
  const bytes = fromBase64Url(jpeg);
  if (toBase64Url(bytes) !== jpeg) throw new E2eeError("malformed", "invite photo jpeg is not canonical base64url");
  if (bytes.length > GROUP_PHOTO_MAX_BYTES) throw new E2eeError("malformed", "invite photo jpeg exceeds the group photo byte bound");
  assertJpeg(bytes, "invite photo jpeg");
}

function parseProfileHeader(bytes: Uint8Array, description: string): { name: string; avatar: Record<string, unknown> } {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new E2eeError("malformed", `${description} is not valid utf-8 JSON`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new E2eeError("malformed", `${description} is not an object`);
  }
  const keys = Object.keys(raw);
  if (keys.length !== 3 || !keys.every((key, index) => key === PROFILE_KEYS[index])) {
    throw new E2eeError("malformed", `${description} keys are not exactly the canonical three`);
  }
  const record = raw as Record<string, unknown>;
  if (record.v !== 1) throw new E2eeError("unsupported", `${description} schema is not v1`);
  if (typeof record.name !== "string") throw new E2eeError("malformed", `${description} name is not a string`);
  assertCanonicalGroupName(record.name);
  const { avatar } = record;
  if (typeof avatar !== "object" || avatar === null || Array.isArray(avatar)) {
    throw new E2eeError("malformed", `${description} avatar is not an object`);
  }
  return { name: record.name, avatar: avatar as Record<string, unknown> };
}

type ParsedAvatar =
  | { kind: "initials" }
  | { kind: "emoji"; emoji: GroupAvatarEmoji }
  | { kind: "photo"; photoField: "photoId" | "jpeg"; value: string };

function parseAvatar(avatar: Record<string, unknown>, photoField: "photoId" | "jpeg"): ParsedAvatar {
  const keys = Object.keys(avatar);
  if (avatar.kind === "initials") {
    if (keys.length !== 1 || keys[0] !== "kind") throw new E2eeError("malformed", "initials avatar keys are not exactly kind");
    return { kind: "initials" };
  }
  if (avatar.kind === "emoji") {
    if (keys.length !== 2 || keys[0] !== "kind" || keys[1] !== "emoji") {
      throw new E2eeError("malformed", "emoji avatar keys are not exactly kind and emoji");
    }
    const { emoji } = avatar;
    if (typeof emoji !== "string" || !isGroupAvatarEmoji(emoji)) {
      throw new E2eeError("malformed", "avatar emoji is not an allowed group emoji");
    }
    return { kind: "emoji", emoji };
  }
  if (avatar.kind === "photo") {
    if (keys.length !== 2 || keys[0] !== "kind" || keys[1] !== photoField) {
      throw new E2eeError("malformed", `photo avatar keys are not exactly kind and ${photoField}`);
    }
    const value = avatar[photoField];
    if (typeof value !== "string") throw new E2eeError("malformed", `photo avatar ${photoField} is not a string`);
    if (photoField === "photoId") assertCanonicalUuid(value, "photo avatar id");
    else assertInviteJpeg(value);
    return { kind: "photo", photoField, value };
  }
  throw new E2eeError("malformed", "avatar kind is not allowed");
}

function decodeGroupProfile(bytes: Uint8Array): GroupProfileV1 {
  const { name, avatar } = parseProfileHeader(bytes, "group profile");
  const parsed = parseAvatar(avatar, "photoId");
  return { v: 1, name, avatar: parsed.kind === "photo" ? { kind: "photo", photoId: parsed.value } : parsed };
}

function decodeInviteProfile(bytes: Uint8Array): InviteProfileV1 {
  const { name, avatar } = parseProfileHeader(bytes, "invite profile");
  const parsed = parseAvatar(avatar, "jpeg");
  return { v: 1, name, avatar: parsed.kind === "photo" ? { kind: "photo", jpeg: parsed.value } : parsed };
}

function groupAvatarJson(avatar: GroupProfileV1["avatar"]): Record<string, string> {
  if (avatar.kind === "initials") return { kind: "initials" };
  if (avatar.kind === "emoji") return { kind: "emoji", emoji: avatar.emoji };
  return { kind: "photo", photoId: avatar.photoId };
}

function inviteAvatarJson(avatar: InviteProfileV1["avatar"]): Record<string, string> {
  if (avatar.kind === "initials") return { kind: "initials" };
  if (avatar.kind === "emoji") return { kind: "emoji", emoji: avatar.emoji };
  return { kind: "photo", jpeg: avatar.jpeg };
}

function encodeGroupProfile(value: GroupProfileV1): Uint8Array {
  assertCanonicalGroupName(value.name);
  const canonical = utf8(JSON.stringify({ v: 1, name: value.name, avatar: groupAvatarJson(value.avatar) }));
  decodeGroupProfile(canonical);
  return canonical;
}

function encodeInviteProfile(value: InviteProfileV1): Uint8Array {
  assertCanonicalGroupName(value.name);
  const canonical = utf8(JSON.stringify({ v: 1, name: value.name, avatar: inviteAvatarJson(value.avatar) }));
  decodeInviteProfile(canonical);
  return canonical;
}

function profileAad(groupId: string, epoch: number, revision: number): Uint8Array {
  return encodeFields("group-profile", [groupId, epoch, revision]);
}

function photoAad(groupId: string, epoch: number, photoId: string): Uint8Array {
  return encodeFields("group-photo", [groupId, epoch, photoId]);
}

function inviteProfileAad(groupId: string, profileEpoch: number, profileRevision: number): Uint8Array {
  return encodeFields("invite-group-profile", [groupId, profileEpoch, profileRevision]);
}

export async function sealGroupProfile(input: GroupScope & { key: CryptoKey; value: GroupProfileV1 }): Promise<Uint8Array> {
  const { groupId, epoch, revision, key, value } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(epoch, "epoch");
  assertCounter(revision, "revision");
  return aeadSeal(key, encodeGroupProfile(value), profileAad(groupId, epoch, revision));
}

export async function openGroupProfile(input: GroupScope & { key: CryptoKey; ct: Uint8Array }): Promise<GroupProfileV1> {
  const { groupId, epoch, revision, key } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(epoch, "epoch");
  assertCounter(revision, "revision");
  const ct = input.ct.slice();
  if (ct.length <= AEAD_OVERHEAD_BYTES || ct.length > GROUP_PROFILE_CT_MAX_BYTES) throw new E2eeError("malformed", "group profile ciphertext length is out of bounds");
  return decodeGroupProfile(await aeadOpen(key, ct, profileAad(groupId, epoch, revision)));
}

export async function sealGroupPhoto(input: PhotoScope & { key: CryptoKey; bytes: Uint8Array }): Promise<Uint8Array> {
  const { groupId, epoch, photoId, key } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(epoch, "epoch");
  assertCanonicalUuid(photoId, "photo id");
  const bytes = input.bytes.slice();
  if (bytes.length > GROUP_PHOTO_MAX_BYTES) throw new E2eeError("malformed", "photo bytes exceed the 128 KiB bound");
  assertJpeg(bytes, "photo bytes");
  return aeadSeal(key, bytes, photoAad(groupId, epoch, photoId));
}

export async function openGroupPhoto(input: PhotoScope & { key: CryptoKey; ct: Uint8Array }): Promise<Uint8Array> {
  const { groupId, epoch, photoId, key } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(epoch, "epoch");
  assertCanonicalUuid(photoId, "photo id");
  const ct = input.ct.slice();
  if (ct.length < AEAD_OVERHEAD_BYTES + JPEG_SIGNATURE_BYTES || ct.length > GROUP_PHOTO_CT_MAX_BYTES) throw new E2eeError("malformed", "photo ciphertext length is out of bounds");
  const bytes = await aeadOpen(key, ct, photoAad(groupId, epoch, photoId));
  assertJpeg(bytes, "opened photo");
  return bytes;
}

export async function sealInviteProfile(input: InviteScope & { key: CryptoKey; value: InviteProfileV1 }): Promise<Uint8Array> {
  const { groupId, profileEpoch, profileRevision, key, value } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(profileEpoch, "profile epoch");
  assertCounter(profileRevision, "profile revision");
  return aeadSeal(key, encodeInviteProfile(value), inviteProfileAad(groupId, profileEpoch, profileRevision));
}

export async function openInviteProfile(input: InviteScope & { key: CryptoKey; ct: Uint8Array }): Promise<InviteProfileV1> {
  const { groupId, profileEpoch, profileRevision, key } = input;
  assertCanonicalUuid(groupId, "group id");
  assertCounter(profileEpoch, "profile epoch");
  assertCounter(profileRevision, "profile revision");
  const ct = input.ct.slice();
  if (ct.length <= AEAD_OVERHEAD_BYTES || ct.length > INVITE_PROFILE_CT_MAX_BYTES) throw new E2eeError("malformed", "invite profile ciphertext length is out of bounds");
  return decodeInviteProfile(await aeadOpen(key, ct, inviteProfileAad(groupId, profileEpoch, profileRevision)));
}
