import type { ActiveAccountKey } from "@/people/domain/account-key";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { advancePin } from "@/keys/infrastructure/key-pin-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { decodeDirectoryKeyRows, type DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { keySession } from "./key-session";
import { currentSession, type Session } from "@/shared/backend/session";

export type TrustedKey = {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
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
  if (directoryPaused()) throw new RequestError("keys_rate_limited");
  const session = currentSession();
  try {
    return await rpc("get_account_keys", { p_user_ids: userIds }, decodeDirectoryKeyRows);
  } catch (error) {
    if (error instanceof RequestError && error.code === "keys_rate_limited" && session.isCurrent()) {
      keySession.directoryPausedUntil = Date.now() + DIRECTORY_PAUSE_MS;
    }
    throw error;
  }
}

export async function fetchDirectoryRows(userIds: readonly string[]): Promise<DirectoryKeyRow[]> {
  const rows: DirectoryKeyRow[] = [];
  for (let index = 0; index < userIds.length; index += ACCOUNT_KEYS_CHUNK) {
    rows.push(...(await readDirectoryChunk(userIds.slice(index, index + ACCOUNT_KEYS_CHUNK))));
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
        rows.push(...(await readDirectoryChunk(chunk)));
        continue;
      } catch (error) {
        if (!(error instanceof RequestError) || error.code !== "keys_rate_limited") throw error;
        limited = true;
      }
    }
    for (const userId of chunk) unreadUserIds.add(userId);
  }
  return { rows, unreadUserIds };
}

/** `session` is the one captured before the lookup that returned `key` started. */
export function rememberContactKey(userId: string, key: ActiveAccountKey | null, session: Session): void {
  if (key === null || !session.isCurrent()) return;
  keySession.contactKeys.set(userId, {
    session,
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

export async function identitiesFor(userIds: string[]): Promise<Map<string, TrustedKey | null>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map<string, TrustedKey | null>();
  const session = currentSession();
  const ownerId = keystoreOwnerId();
  if (ownerId === null) throw new RequestError("account_locked");
  return identityViews({ unique, serverRows: await fetchDirectoryRows(unique), session, ownerId });
}

function trustedKeyOf(row: DirectoryKeyRow): TrustedKey {
  return {
    userId: row.userId,
    generation: row.generation,
    identityPublicRaw: fromPgBytea(row.identityPublicKey),
    encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
  };
}

async function identityViews({
  unique,
  serverRows,
  session,
  ownerId,
}: {
  unique: readonly string[];
  serverRows: readonly DirectoryKeyRow[];
  session: Session;
  ownerId: string;
}): Promise<Map<string, TrustedKey | null>> {
  const views = new Map<string, TrustedKey | null>();
  const rows = [...serverRows];
  for (const userId of unique) {
    const remembered = keySession.contactKeys.get(userId);
    if (remembered?.session === session && !rows.some((row) => row.userId === userId)) rows.push(remembered.row);
  }
  const activeByUser = new Map<string, DirectoryKeyRow>();
  for (const row of rows) {
    if (row.supersededAt === null && !activeByUser.has(row.userId)) activeByUser.set(row.userId, row);
  }
  for (const userId of unique) {
    const active = activeByUser.get(userId);
    if (!active) continue;
    const trusted = trustedKeyOf(active);
    const advance = await advancePin(ownerId, trusted);
    if (!session.isCurrent()) break;
    views.set(userId, advance === "refused" ? null : trusted);
  }
  return views;
}
