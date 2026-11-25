import type { ClaimCredential } from "@/lib/claim-qr";

const KEY_PREFIX = "dividimos:claim-token:";

/** The group and epoch a keyed claim link was sealed at; a rotation past that epoch deletes the link. */
export type ClaimLinkSeal = { groupId: string; epoch: number };

export interface CachedClaimToken extends ClaimCredential {
  expiresAt: string;
  sealedAt: ClaimLinkSeal | null;
}

function claimLinkSeal(value: unknown): ClaimLinkSeal | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("groupId" in value) || typeof value.groupId !== "string") return null;
  if (!("epoch" in value) || typeof value.epoch !== "number") return null;
  return { groupId: value.groupId, epoch: value.epoch };
}

function cachedClaimToken(value: unknown): CachedClaimToken | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("token" in value) || typeof value.token !== "string") return null;
  if (!("expiresAt" in value) || typeof value.expiresAt !== "string") return null;
  // Entries written before claim links carried a key have no linkKey or sealedAt field.
  const linkKey = "linkKey" in value ? value.linkKey : null;
  if (linkKey !== null && typeof linkKey !== "string") return null;
  const sealedAt = "sealedAt" in value ? claimLinkSeal(value.sealedAt) : null;
  return { token: value.token, linkKey, expiresAt: value.expiresAt, sealedAt };
}

function parseEntry(raw: string): CachedClaimToken | null {
  try {
    return cachedClaimToken(JSON.parse(raw));
  } catch {
    // A value from before the expiry was tracked is a bare token string.
    return null;
  }
}

export function readClaimTokenEntry(guestId: string): CachedClaimToken | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(KEY_PREFIX + guestId);
  } catch {
    return null;
  }
  if (!raw) return null;

  const entry = parseEntry(raw);
  if (!entry || Date.parse(entry.expiresAt) <= Date.now()) {
    clearClaimToken(guestId);
    return null;
  }
  return entry;
}

export function readClaimToken(guestId: string): string | null {
  return readClaimTokenEntry(guestId)?.token ?? null;
}

export function writeClaimToken(guestId: string, entry: CachedClaimToken): void {
  try {
    const stored: CachedClaimToken = {
      token: entry.token,
      linkKey: entry.linkKey,
      expiresAt: entry.expiresAt,
      sealedAt: entry.sealedAt,
    };
    window.localStorage.setItem(KEY_PREFIX + guestId, JSON.stringify(stored));
  } catch {
    return;
  }
}

/** Drops keyed links sealed before a group's current epoch: the rotation that passed them deleted them. */
export function forgetClaimTokensSealedBefore(currentEpochs: ReadonlyMap<string, number>): void {
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  const stale: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(KEY_PREFIX)) continue;
    const raw = storage.getItem(key);
    const sealedAt = raw === null ? null : parseEntry(raw)?.sealedAt ?? null;
    if (sealedAt === null) continue;
    const current = currentEpochs.get(sealedAt.groupId);
    if (current !== undefined && sealedAt.epoch < current) stale.push(key);
  }
  for (const key of stale) storage.removeItem(key);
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
