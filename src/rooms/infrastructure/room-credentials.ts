import { fromBase64Url, toBase64Url } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { JsonObject } from "@/shared/kernel/wire";

export interface StoredRoomCredentials {
  joinToken?: string;
  memberToken?: string;
  roomKey?: string;
  inviteToken?: string;
  inviteKey?: string;
}

const CREDENTIAL_PREFIX = "dividimos.assignment-room.";
export const JOIN_TOKEN = /^armj1_[A-Za-z0-9_-]{43}$/;
const MEMBER_TOKEN = /^armm1_[A-Za-z0-9_-]{43}$/;
const ROOM_KEY = /^[A-Za-z0-9_-]{43}$/;

function storage(): Storage {
  if (typeof window === "undefined" || !window.localStorage) {
    throw new RequestError("invalid_token");
  }
  return window.localStorage;
}

function credentialKey(roomId: string): string {
  return `${CREDENTIAL_PREFIX}${roomId}`;
}

export function readCredentials(roomId: string): StoredRoomCredentials {
  let raw: string | null;
  try {
    raw = storage().getItem(credentialKey(roomId));
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = JsonObject.safeParse(value);
    if (!parsed.success) return {};
    const record = parsed.data;
    return {
      joinToken:
        typeof record.joinToken === "string" && JOIN_TOKEN.test(record.joinToken)
          ? record.joinToken
          : undefined,
      memberToken:
        typeof record.memberToken === "string" && MEMBER_TOKEN.test(record.memberToken)
          ? record.memberToken
          : undefined,
      roomKey: typeof record.roomKey === "string" && ROOM_KEY.test(record.roomKey)
        ? record.roomKey : undefined,
      inviteToken: typeof record.inviteToken === "string" && JOIN_TOKEN.test(record.inviteToken)
        ? record.inviteToken : undefined,
      inviteKey: typeof record.inviteKey === "string" && ROOM_KEY.test(record.inviteKey)
        ? record.inviteKey : undefined,
    };
  } catch {
    return {};
  }
}

export function writeCredentials(roomId: string, value: StoredRoomCredentials): void {
  try {
    if (!value.joinToken && !value.memberToken && !value.inviteToken && !value.roomKey) {
      storage().removeItem(credentialKey(roomId));
      return;
    }
    storage().setItem(credentialKey(roomId), JSON.stringify(value));
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
}

export function getRoomKeyBytes(roomId: string): Uint8Array | null {
  const { roomKey } = readCredentials(roomId);
  return roomKey === undefined ? null : fromBase64Url(roomKey);
}

export function rememberRoomKey(roomId: string, roomKey: Uint8Array): void {
  writeCredentials(roomId, { ...readCredentials(roomId), roomKey: toBase64Url(roomKey) });
}

export function roomInviteToken(
  roomId: string, invite?: { joinToken: string; roomKey: Uint8Array },
): string | null {
  const credentials = readCredentials(roomId);
  if (invite && !credentials.joinToken) {
    const inviteToken = invite.joinToken;
    const key = toBase64Url(invite.roomKey);
    const { memberToken } = credentials;
    const seatConfirmed = memberToken && (!credentials.inviteToken || credentials.inviteKey);
    writeCredentials(roomId, seatConfirmed
      ? { ...credentials, inviteToken, inviteKey: key }
      : { memberToken, inviteToken, roomKey: key });
    return inviteToken;
  }
  return credentials.inviteToken ?? null;
}

export function clearAllRoomCredentials(): void {
  try {
    const roomStorage = storage();
    const keys: string[] = [];
    for (let index = 0; index < roomStorage.length; index += 1) {
      const key = roomStorage.key(index);
      if (key?.startsWith(CREDENTIAL_PREFIX)) keys.push(key);
    }
    for (const key of keys) roomStorage.removeItem(key);
  } catch {
    // Credential cleanup is best effort when browser storage is unavailable.
  }
}

export function randomToken(prefix: "armj1" | "armm1"): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) throw new RequestError("invalid_token");
  try {
    const bytes = new Uint8Array(32);
    cryptoApi.getRandomValues(bytes);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    if (encoded.length !== 43) throw new Error("invalid credential length");
    return `${prefix}_${encoded}`;
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
}

export function randomUuid(): string {
  if (!globalThis.crypto?.randomUUID) throw new RequestError("invalid_token");
  return globalThis.crypto.randomUUID();
}

export function localJoinToken(roomId: string): string | null {
  return readCredentials(roomId).joinToken ?? null;
}

export function getRoomMemberToken(roomId: string): string | null {
  return readCredentials(roomId).memberToken ?? null;
}

export function forgetRoomJoinToken(roomId: string): void {
  try {
    const { memberToken, roomKey } = readCredentials(roomId);
    writeCredentials(roomId, { memberToken, roomKey: memberToken ? roomKey : undefined });
  } catch {
    // The recorded room remains valid when browser storage is unavailable.
  }
}

export function forgetRoomMemberToken(roomId: string): void {
  writeCredentials(roomId, { ...readCredentials(roomId), memberToken: undefined });
}
