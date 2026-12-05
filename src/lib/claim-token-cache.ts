
import type { KeyStoreStatus } from "@/stores/key-store";

const KEY_PREFIX = "dividimos:claim-token:";

/** The group and epoch a keyed claim link was sealed at; a rotation past that epoch deletes the link. */
export type ClaimLinkSeal = { groupId: string; epoch: number };

export interface CachedClaimToken {
  token: string;
  expiresAt: string;
}

/** The account that may read or write claim tokens: only while its keys are unlocked. */
export function readyOwnerId(state: { status: KeyStoreStatus; userId: string | null }): string | null {
  return state.status === "ready" ? state.userId : null;
}

/** A keyed link is current only while its seal names the group's latest epoch; an unknown group fails closed. */
export function isCurrentSeal(sealedAt: ClaimLinkSeal | null, epochs: Readonly<Record<string, number>>): boolean {
  return sealedAt === null || epochs[sealedAt.groupId] === sealedAt.epoch;
}

export function readClaimTokenEntry(guestId: string): CachedClaimToken | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(KEY_PREFIX + guestId);
  } catch {
    return null;
  }
  if (!raw) return null;

  // A value from before the expiry was tracked is a bare token string.
  const parsed: unknown = ((): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  })();

  if (!isCachedClaimToken(parsed) || Date.parse(parsed.expiresAt) <= Date.now()) {
    clearClaimToken(guestId);
    return null;
  }
  return parsed;
}

export function writeClaimToken(guestId: string, token: string, expiresAt: string): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + guestId, JSON.stringify({ token, expiresAt }));
  } catch {
    return;
  }
}

export function clearClaimToken(guestId: string): void {
  try {
    window.localStorage.removeItem(KEY_PREFIX + guestId);
  } catch {
    return;
  }
}

export function clearAllClaimTokens(): void {
  const keys: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (key?.startsWith(KEY_PREFIX)) keys.push(key);
  }
  for (const key of keys) window.localStorage.removeItem(key);
}

function isCachedClaimToken(value: unknown): value is CachedClaimToken {
  if (typeof value !== "object" || value === null) return false;
  return (
    "token" in value &&
    typeof value.token === "string" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "string"
  );
}

export function readClaimToken(guestId: string): string | null {
  return readClaimTokenEntry(guestId)?.token ?? null;
}
