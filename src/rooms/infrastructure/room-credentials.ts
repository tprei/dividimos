import { fromBase64Url, toBase64Url } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { JsonObject } from "@/shared/kernel/wire";

export interface StoredRoomNumber {
  digits: string;
  /** The invite this number opens. A newer invite needs a new number. */
  joinToken: string;
  /** By this device's clock, in milliseconds. */
  expiresAt: number;
}

export interface StoredRoomCredentials {
  joinToken?: string;
  memberToken?: string;
  roomKey?: string;
  inviteToken?: string;
  inviteKey?: string;
  number?: StoredRoomNumber;
}

const CREDENTIAL_PREFIX = "dividimos.assignment-room.";
const HOST_KEY_PREFIX = "dividimos.room-host-key.";
const SEALED_GENERATION_KEY = "dividimos.room-host-keys-generation";
export const JOIN_TOKEN = /^armj1_[A-Za-z0-9_-]{43}$/;
const MEMBER_TOKEN = /^armm1_[A-Za-z0-9_-]{43}$/;
const ROOM_KEY = /^[A-Za-z0-9_-]{43}$/;

function readStoredNumber(value: unknown): StoredRoomNumber | undefined {
  const parsed = JsonObject.safeParse(value);
  if (!parsed.success) return undefined;
  const { digits, joinToken, expiresAt } = parsed.data;
  if (typeof digits !== "string" || typeof joinToken !== "string" || typeof expiresAt !== "number") return undefined;
  return { digits, joinToken, expiresAt };
}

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
      number: readStoredNumber(record.number),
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

/**
 * The key of a room this person hosts, as this device holds it. The server's copy is sealed under the
 * account keys and stops opening once they are replaced. A key that came in an invite link never counts.
 */
export function getHostRoomKey(roomId: string): Uint8Array | null {
  try {
    const kept = storage().getItem(`${HOST_KEY_PREFIX}${roomId}`);
    if (kept !== null && ROOM_KEY.test(kept)) return fromBase64Url(kept);
    const { joinToken, inviteToken, roomKey } = readCredentials(roomId);
    const cameFromLink = joinToken === undefined || inviteToken !== undefined;
    return cameFromLink || roomKey === undefined ? null : fromBase64Url(roomKey);
  } catch {
    // Without browser storage the server's copy is the only one.
    return null;
  }
}

export function keepHostRoomKey(roomId: string, roomKey: Uint8Array): void {
  try {
    storage().setItem(`${HOST_KEY_PREFIX}${roomId}`, toBase64Url(roomKey));
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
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

function storedRoomKeys(roomStorage: Storage): { key: string; roomId: string }[] {
  return Array.from({ length: roomStorage.length }, (_, index) => roomStorage.key(index) ?? "").flatMap((key) => {
    const prefix = [CREDENTIAL_PREFIX, HOST_KEY_PREFIX].find((candidate) => key.startsWith(candidate));
    return prefix === undefined ? [] : [{ key, roomId: key.slice(prefix.length) }];
  });
}

/** The rooms this person hosts whose key this device holds. */
export function heldHostRoomIds(): string[] {
  try {
    const roomIds = new Set(storedRoomKeys(storage()).map(({ roomId }) => roomId));
    return [...roomIds].filter((roomId) => getHostRoomKey(roomId) !== null);
  } catch {
    return [];
  }
}

/** Whether the server's copies of those keys are known to be sealed under this generation of the account keys. */
export function hostKeysSealedUnder(generation: number): boolean {
  try {
    return storage().getItem(SEALED_GENERATION_KEY) === String(generation);
  } catch {
    return false;
  }
}

export function markHostKeysSealed(generation: number): void {
  try {
    storage().setItem(SEALED_GENERATION_KEY, String(generation));
  } catch {
    // Without the mark the copies are only checked again next time.
  }
}

export function clearAllRoomCredentials(): void {
  try {
    const roomStorage = storage();
    for (const { key } of storedRoomKeys(roomStorage)) roomStorage.removeItem(key);
    roomStorage.removeItem(SEALED_GENERATION_KEY);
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
    const hostKey = getHostRoomKey(roomId);
    if (hostKey !== null) keepHostRoomKey(roomId, hostKey);
    const { memberToken, roomKey } = readCredentials(roomId);
    writeCredentials(roomId, { memberToken, roomKey: memberToken ? roomKey : undefined });
  } catch {
    // The recorded room remains valid when browser storage is unavailable.
  }
}

export function forgetRoomMemberToken(roomId: string): void {
  writeCredentials(roomId, { ...readCredentials(roomId), memberToken: undefined });
}
