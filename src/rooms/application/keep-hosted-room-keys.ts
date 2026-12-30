import { isAcceptedMember } from "@/groups/domain/membership";
import { useKeyStore } from "@/keys/application/keys-store";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { loadLedger } from "@/ledger/application/load-ledger";
import { openOwnerWrap } from "@/rooms/application/read-room-key";
import {
  getHostRoomKey,
  heldHostRoomIds,
  hostKeysSealedUnder,
  keepHostRoomKey,
  markHostKeysSealed,
} from "@/rooms/infrastructure/room-credentials";
import { sealRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { decodeHostedRooms } from "@/rooms/infrastructure/room-wire";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { logSyncFailure, RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { coalescedRead } from "@/store/read-status";

type RoomKeyInput = { roomId: string; account: UnlockedAccount; session: Session };

const RESEAL_KEY = "hostedRoomKeys";

/**
 * Copies to this device the keys of the rooms this person hosts, open or already recorded, while the
 * account keys that seal them still open them. The account is taken once at the start, so a read that
 * ends after those keys were replaced still counts. A room that cannot be read never holds back the rest.
 */
export async function keepHostedRoomKeys(): Promise<void> {
  const { account } = useKeyStore.getState();
  if (account === null) return;
  const session = currentSession();
  const { groups } = useAppStore.getState();
  const groupIds = Object.keys(groups).filter((id) => isAcceptedMember(groups[id].members, account.userId));
  const asked = new Set<string>();
  const keepListed = async (list: Promise<string[]>) => {
    try {
      const roomIds = (await list).filter((roomId) => !asked.has(roomId));
      for (const roomId of roomIds) asked.add(roomId);
      await Promise.all(roomIds.map((roomId) => keepRoomKey({ roomId, account, session }).catch(logFailure)));
    } catch (error) {
      logFailure(error);
    }
  };
  await Promise.all([
    keepListed(Promise.resolve(knownRoomIds(account.userId))),
    keepListed(newestOpenRoomIds()),
    ...groupIds.map((groupId) => keepListed(recordedRoomIds(groupId, account.userId))),
  ]);
}

function logFailure(error: unknown): void {
  logSyncFailure("[assignment-room] keeping a hosted room's key failed:", error);
}

function knownRoomIds(hostId: string): string[] {
  const { assignmentRoomSummaries, hostedAssignmentRooms } = useAppStore.getState();
  const rooms = [...Object.values(assignmentRoomSummaries), ...hostedAssignmentRooms].filter(
    ({ host, status }) => host.id === hostId && status !== "cancelled",
  );
  return [...new Set(rooms.map(({ id }) => id))];
}

async function newestOpenRoomIds(): Promise<string[]> {
  const rooms = await rpc("list_hosted_assignment_rooms", {}, decodeHostedRooms);
  return rooms.map(({ id }) => id);
}

async function recordedRoomIds(groupId: string, hostId: string): Promise<string[]> {
  const { state } = await loadLedger(groupId);
  return [...state.expenses.values()].flatMap(({ creatorId, v1AssignmentRoomId }) =>
    creatorId === hostId && v1AssignmentRoomId !== null ? [v1AssignmentRoomId] : [],
  );
}

async function keepRoomKey({ roomId, account, session }: RoomKeyInput): Promise<void> {
  if (getHostRoomKey(roomId) !== null) return;
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  if (wrap.kind !== "owner") return;
  const roomKey = await openOwnerWrap({ roomId, account, ct: fromPgBytea(wrap.ct) });
  if (session.isCurrent()) keepHostRoomKey(roomId, roomKey);
}

/**
 * Replacing the account keys, as disconnecting a phone does, leaves the server's copies of the hosted rooms' keys
 * sealed under the old ones, and signing out clears the only copies that still open. So once per generation of the
 * account keys, whatever this device holds is sealed again under the ones in use. It retries on the next change.
 */
export function resealHostedRoomKeys(): Promise<void> {
  return coalescedRead(RESEAL_KEY, async () => {
    const { account } = useKeyStore.getState();
    if (account === null || hostKeysSealedUnder(account.generation)) return;
    const session = currentSession();
    const outcomes = await Promise.allSettled(
      heldHostRoomIds().map((roomId) => resealRoomKey({ roomId, account, session })),
    );
    const failures = outcomes.filter((outcome) => outcome.status === "rejected");
    for (const { reason } of failures)
      logSyncFailure("[assignment-room] sealing a hosted room's key again failed:", reason);
    if (failures.length === 0 && session.isCurrent()) markHostKeysSealed(account.generation);
  });
}

/** The room is gone, is not this person's, or another of their devices has just sealed its key again. */
const NOTHING_TO_RESEAL: ReadonlySet<RequestErrorCode> = new Set([
  "room_not_found",
  "room_cancelled",
  "room_host_required",
  "not_a_member",
  "stale_version",
]);

async function resealRoomKey({ roomId, account, session }: RoomKeyInput): Promise<void> {
  const roomKey = getHostRoomKey(roomId);
  if (roomKey === null) return;
  try {
    const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
    if (wrap.kind !== "owner" || (await opensUnder(account, roomId, fromPgBytea(wrap.ct)))) return;
    const ct = await sealRoomOwnerKey({ roomId, hostUserId: account.userId, roomKey, ownerKey: account.selfDataKey });
    session.assertCurrent();
    await rpcVoid("put_assignment_room_owner_key", {
      p_room_id: roomId,
      p_ct: toPgBytea(ct),
      p_account_generation: account.generation,
      p_expected_ct: wrap.ct,
    });
  } catch (error) {
    if (!(error instanceof RequestError && NOTHING_TO_RESEAL.has(error.code))) throw error;
  }
}

async function opensUnder(account: UnlockedAccount, roomId: string, ct: Uint8Array): Promise<boolean> {
  try {
    await openOwnerWrap({ roomId, account, ct });
    return true;
  } catch (error) {
    if (error instanceof RequestError && error.code === "room_key_replaced") return false;
    throw error;
  }
}
