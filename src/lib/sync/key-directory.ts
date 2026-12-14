import type { ActiveAccountKey } from "@/types/ledger";
import { equalBytes, fromPgBytea } from "@/lib/e2ee/bytes";
import { verifySignature } from "@/lib/e2ee/identity";
import { endorsementMessage } from "@/lib/e2ee/labels";
import { advancePin, getPin, type PinRecord } from "@/lib/e2ee/keystore";
import { type ChangedIdentity, useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { decodeDirectoryKeyRows, type DirectoryKeyRow } from "./key-directory-wire";
import { keySession } from "./key-session";

export type TrustedKey = {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
};

/**
 * `trusted` is null when the directory no longer matches this device's pin
 * (missing row or different bytes for the pinned generation): nothing is
 * trusted for that person until someone taps Liberar or verifies the code.
 * `newerUntrusted` is the active generation when it is newer than the pin and
 * not trusted. `unendorsed` means that generation carries no endorsement, so an
 * epoch may leave the member out of its wraps until the key is endorsed.
 */
export type IdentityView = {
  trusted: TrustedKey | null;
  newerUntrusted: { generation: number; unendorsed: boolean } | null;
};

// get_account_keys takes at most 100 ids per request (C9).
const ACCOUNT_KEYS_CHUNK = 100;
const DIRECTORY_PAUSE_MS = 60_000;

export function keystoreOwnerId(): string | null {
  const { account, userId } = useKeyStore.getState();
  if (account !== null) return userId === null || account.userId === userId ? account.userId : null;
  return userId;
}

export function directoryPaused(): boolean {
  return Date.now() < keySession.directoryPausedUntil;
}

async function readDirectoryChunk(userIds: string[]): Promise<DirectoryKeyRow[]> {
  if (directoryPaused()) throw new LedgerError("keys_rate_limited");
  const auth = getAuthGeneration();
  try {
    return await rpc("get_account_keys", { p_user_ids: userIds }, decodeDirectoryKeyRows);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "keys_rate_limited" && getAuthGeneration() === auth) {
      keySession.directoryPausedUntil = Date.now() + DIRECTORY_PAUSE_MS;
    }
    throw error;
  }
}

export async function fetchDirectoryRows(userIds: readonly string[]): Promise<DirectoryKeyRow[]> {
  const rows: DirectoryKeyRow[] = [];
  for (let index = 0; index < userIds.length; index += ACCOUNT_KEYS_CHUNK) {
    rows.push(...await readDirectoryChunk(userIds.slice(index, index + ACCOUNT_KEYS_CHUNK)));
  }
  return rows;
}

export async function fetchDirectoryRowsOrDefer(
  userIds: readonly string[],
): Promise<{ rows: DirectoryKeyRow[]; unreadUserIds: Set<string> }> {
  const rows: DirectoryKeyRow[] = [];
  const unreadUserIds = new Set<string>();
  let limited = false;
  for (let index = 0; index < userIds.length; index += ACCOUNT_KEYS_CHUNK) {
    const chunk = userIds.slice(index, index + ACCOUNT_KEYS_CHUNK);
    if (!limited) {
      try {
        rows.push(...await readDirectoryChunk(chunk));
        continue;
      } catch (error) {
        if (!(error instanceof LedgerError) || error.code !== "keys_rate_limited") throw error;
        limited = true;
      }
    }
    for (const userId of chunk) unreadUserIds.add(userId);
  }
  return { rows, unreadUserIds };
}

/** `auth` is the generation captured before the lookup that returned `key` started. */
export function rememberContactKey(userId: string, key: ActiveAccountKey | null, auth: number): void {
  if (key === null || getAuthGeneration() !== auth) return;
  keySession.contactKeys.set(userId, {
    auth,
    row: {
      userId,
      generation: key.generation,
      identityPublicKey: key.identityPublicKey,
      encryptionPublicKey: key.encryptionPublicKey,
      endorsement: key.endorsement,
      createdAt: new Date().toISOString(),
      supersededAt: null,
    },
  });
}

export async function identitiesFor(userIds: string[]): Promise<Map<string, IdentityView>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map<string, IdentityView>();
  const auth = getAuthGeneration();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new LedgerError("account_locked");
  return identityViews({ unique, serverRows: await fetchDirectoryRows(unique), auth, ownerId, purpose: "wrap" });
}

export function trustedKeyOf(row: DirectoryKeyRow): TrustedKey {
  return {
    userId: row.userId,
    generation: row.generation,
    identityPublicRaw: fromPgBytea(row.identityPublicKey),
    encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
  };
}

export async function endorsedRow(
  rows: readonly DirectoryKeyRow[],
  pin: PinRecord,
): Promise<DirectoryKeyRow | null> {
  let trusted = rows.find(
    (row) => row.generation === pin.generation && equalBytes(fromPgBytea(row.identityPublicKey), pin.identityPublicRaw),
  );
  while (trusted) {
    const generation = trusted.generation + 1;
    const next = rows.find((row) => row.generation === generation);
    if (!next || next.endorsement === null) break;
    const key = trustedKeyOf(next);
    const valid = await verifySignature(
      fromPgBytea(trusted.identityPublicKey),
      endorsementMessage(key.userId, key.generation, key.identityPublicRaw, key.encryptionPublicRaw),
      fromPgBytea(next.endorsement),
    );
    if (!valid) break;
    trusted = next;
  }
  return trusted ?? null;
}

async function resolveIdentity(input: {
  active: DirectoryKeyRow;
  rows: DirectoryKeyRow[];
  auth: number;
  ownerId: string;
  policy: "tofu" | "endorsement";
}): Promise<{ trusted: TrustedKey | null; hadPin: boolean }> {
  const { active, rows, auth, policy } = input;
  while (getAuthGeneration() === auth) {
    const pin = await getPin(input.ownerId, active.userId);
    const row = pin ? await endorsedRow(rows, pin) : policy === "tofu" ? active : null;
    if (getAuthGeneration() !== auth) break;
    if (!row) return { trusted: null, hadPin: pin !== null };
    const trusted = trustedKeyOf(row);
    if (pin?.generation === trusted.generation) return { trusted, hadPin: true };
    if (await advancePin(input.ownerId, trusted) !== "refused") return { trusted, hadPin: pin !== null };
  }
  return { trusted: null, hadPin: false };
}

export async function identityViews({ unique, serverRows, auth, ownerId, purpose }: {
  unique: readonly string[];
  serverRows: readonly DirectoryKeyRow[];
  auth: number;
  ownerId: string;
  purpose: "wrap" | "refresh";
}): Promise<Map<string, IdentityView>> {
  const views = new Map<string, IdentityView>();
  const changed: Record<string, ChangedIdentity> = {};
  const cleared = new Set<string>();
  const rows = [...serverRows];
  for (const userId of unique) {
    const remembered = keySession.contactKeys.get(userId);
    if (remembered?.auth === auth && !rows.some((row) => row.userId === userId)) rows.push(remembered.row);
  }
  const rowsByUser = new Map<string, DirectoryKeyRow[]>();
  for (const row of rows) {
    const existing = rowsByUser.get(row.userId);
    if (existing) existing.push(row);
    else rowsByUser.set(row.userId, [row]);
  }
  for (const userId of unique) {
    const userRows = rowsByUser.get(userId) ?? [];
    const active = userRows.find((row) => row.supersededAt === null);
    if (!active) continue;
    const { trusted, hadPin } = await resolveIdentity({
      active,
      rows: userRows,
      auth,
      ownerId,
      policy: purpose === "refresh" ? "endorsement" : "tofu",
    });
    if (getAuthGeneration() !== auth) break;
    const untrustedActive = hadPin && (trusted === null || active.generation > trusted.generation);
    views.set(userId, {
      trusted,
      newerUntrusted: untrustedActive
        ? { generation: active.generation, unendorsed: active.endorsement === null }
        : null,
    });
    if (untrustedActive) changed[userId] = { generation: active.generation, endorsed: false };
    else if (useKeyStore.getState().changedIdentities[userId] !== undefined) cleared.add(userId);
  }
  if (getAuthGeneration() === auth && (Object.keys(changed).length > 0 || cleared.size > 0)) {
    const store = useKeyStore.getState();
    const next = Object.entries({ ...store.changedIdentities, ...changed });
    store.setChangedIdentities(Object.fromEntries(next.filter(([userId]) => !cleared.has(userId))));
  }
  return views;
}
