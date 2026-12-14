import { z } from "zod/mini";
import type { ClaimCredential } from "@/lib/claim-qr";
import { JsNumber } from "@/lib/storage-wire";
import { WireString } from "@/lib/wire";
import type { KeyStoreStatus } from "@/stores/key-store";

const KEY_PREFIX = "dividimos:claim-token:";

/** The group and epoch a keyed claim link was sealed at; a rotation past that epoch deletes the link. */
export type ClaimLinkSeal = { groupId: string; epoch: number };

export interface CachedClaimToken extends ClaimCredential {
  expiresAt: string;
  sealedAt: ClaimLinkSeal | null;
}

interface StoredClaimToken extends CachedClaimToken {
  ownerId: string;
}

/** The account that may read or write claim tokens: only while its keys are unlocked. */
export function readyOwnerId(state: { status: KeyStoreStatus; userId: string | null }): string | null {
  return state.status === "ready" ? state.userId : null;
}

/** A keyed link is current only while its seal names the group's latest epoch; an unknown group fails closed. */
export function isCurrentSeal(sealedAt: ClaimLinkSeal | null, epochs: Readonly<Record<string, number>>): boolean {
  return sealedAt === null || epochs[sealedAt.groupId] === sealedAt.epoch;
}

const ClaimLinkSealSchema = z.object({ groupId: WireString, epoch: JsNumber });

// Entries written before claim links carried a key have no linkKey or sealedAt field.
const StoredClaimTokenSchema = z.pipe(
  z.object({
    ownerId: WireString,
    token: WireString,
    expiresAt: WireString,
    linkKey: z.exactOptional(z.nullable(WireString)),
    sealedAt: z.optional(z.unknown()),
  }),
  z.transform(({ linkKey, sealedAt, ...record }) => {
    const seal = ClaimLinkSealSchema.safeParse(sealedAt);
    return { ...record, linkKey: linkKey ?? null, sealedAt: seal.success ? seal.data : null };
  }),
);

function parseEntry(raw: string): StoredClaimToken | null {
  try {
    const entry = StoredClaimTokenSchema.safeParse(JSON.parse(raw));
    return entry.success ? entry.data : null;
  } catch {
    // A value from before the expiry was tracked is a bare token string.
    return null;
  }
}

/** Reads only a link its own account wrote; another account's row stays in place and reads as absent. */
export function readClaimTokenEntry(guestId: string, ownerId: string): CachedClaimToken | null {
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
  if (entry.ownerId !== ownerId) return null;
  return { token: entry.token, linkKey: entry.linkKey, expiresAt: entry.expiresAt, sealedAt: entry.sealedAt };
}

export function writeClaimToken(guestId: string, ownerId: string, entry: CachedClaimToken): void {
  try {
    const stored: StoredClaimToken = {
      ownerId,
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
