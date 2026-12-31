import * as z from "zod/mini";
import { JsNumber } from "@/shared/kernel/storage-wire";
import { WireString } from "@/shared/kernel/wire";
import type { KeyStoreStatus } from "../domain/key-status";

const KEY_PREFIX = "dividimos:claim-token:";

/** The group and epoch a keyed claim link was sealed at; a rotation past that epoch deletes the link. */
export type ClaimLinkSeal = { groupId: string; epoch: number };

/** A link this device made: a guest's, kept under the guest's id, or a group's invite, under the group's. */
export interface CachedClaimToken {
  token: string;
  linkKey: string;
  expiresAt: string;
  sealedAt: ClaimLinkSeal;
  /** The bill version sealed into the link, and the link's generation; the server refuses it past the generation. */
  versionNo?: number;
  generation?: number;
  /** A request that could have replaced or disabled the link got no answer. */
  unconfirmed?: boolean;
}

interface StoredClaimToken extends CachedClaimToken {
  ownerId: string;
}

/** The account that may read or write claim tokens: only while its keys are unlocked. */
export function readyOwnerId(state: { status: KeyStoreStatus; userId: string | null }): string | null {
  return state.status === "ready" ? state.userId : null;
}

/** A link is current only while its seal names the group's latest epoch; an unknown group fails closed. */
export function isCurrentSeal(sealedAt: ClaimLinkSeal, epochs: Readonly<Record<string, number>>): boolean {
  return epochs[sealedAt.groupId] === sealedAt.epoch;
}

const StoredClaimTokenSchema = z.object({
  ownerId: WireString,
  token: WireString,
  linkKey: WireString,
  expiresAt: WireString,
  sealedAt: z.object({ groupId: WireString, epoch: JsNumber }),
  versionNo: z.optional(JsNumber),
  generation: z.optional(JsNumber),
  unconfirmed: z.optional(z.boolean()),
});

function parseEntry(raw: string): StoredClaimToken | null {
  try {
    const entry = StoredClaimTokenSchema.safeParse(JSON.parse(raw));
    return entry.success ? entry.data : null;
  } catch {
    return null;
  }
}

/** Reads only a link its own account wrote; another account's row stays in place and reads as absent. */
export function readClaimTokenEntry(id: string, ownerId: string): CachedClaimToken | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(KEY_PREFIX + id);
  } catch {
    return null;
  }
  if (!raw) return null;

  const entry = parseEntry(raw);
  if (!entry || Date.parse(entry.expiresAt) <= Date.now()) {
    clearClaimToken(id);
    return null;
  }
  if (entry.ownerId !== ownerId) return null;
  return {
    token: entry.token,
    linkKey: entry.linkKey,
    expiresAt: entry.expiresAt,
    sealedAt: entry.sealedAt,
    versionNo: entry.versionNo,
    generation: entry.generation,
    unconfirmed: entry.unconfirmed,
  };
}

export function writeClaimToken(id: string, ownerId: string, entry: CachedClaimToken): void {
  try {
    const stored: StoredClaimToken = {
      ownerId,
      token: entry.token,
      linkKey: entry.linkKey,
      expiresAt: entry.expiresAt,
      sealedAt: entry.sealedAt,
      versionNo: entry.versionNo,
      generation: entry.generation,
      unconfirmed: entry.unconfirmed,
    };
    window.localStorage.setItem(KEY_PREFIX + id, JSON.stringify(stored));
  } catch {
    return;
  }
}

/** Drops links sealed before a group's current epoch: the rotation that passed them deleted them. */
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
    const sealedAt = raw === null ? undefined : parseEntry(raw)?.sealedAt;
    if (sealedAt === undefined) continue;
    const current = currentEpochs.get(sealedAt.groupId);
    if (current !== undefined && sealedAt.epoch < current) stale.push(key);
  }
  for (const key of stale) storage.removeItem(key);
}

export function clearClaimToken(id: string): void {
  try {
    window.localStorage.removeItem(KEY_PREFIX + id);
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
