import { isAcceptedMember } from "@/groups/domain/membership";
import { useKeyStore } from "@/keys/application/keys-store";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { loadLedger } from "@/ledger/application/load-ledger";
import { openOwnerWrap } from "@/rooms/application/read-room-key";
import { getHostRoomKey, keepHostRoomKey } from "@/rooms/infrastructure/room-credentials";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { decodeHostedRooms } from "@/rooms/infrastructure/room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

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
  const rooms = [...Object.values(assignmentRoomSummaries), ...hostedAssignmentRooms]
    .filter(({ host, status }) => host.id === hostId && status !== "cancelled");
  return [...new Set(rooms.map(({ id }) => id))];
}

async function newestOpenRoomIds(): Promise<string[]> {
  const rooms = await rpc("list_hosted_assignment_rooms", {}, decodeHostedRooms);
  return rooms.map(({ id }) => id);
}

async function recordedRoomIds(groupId: string, hostId: string): Promise<string[]> {
  const { state } = await loadLedger(groupId);
  return [...state.expenses.values()].flatMap(({ creatorId, v1AssignmentRoomId }) =>
    creatorId === hostId && v1AssignmentRoomId !== null ? [v1AssignmentRoomId] : []);
}

async function keepRoomKey(input: { roomId: string; account: UnlockedAccount; session: Session }): Promise<void> {
  const { roomId, account, session } = input;
  if (getHostRoomKey(roomId) !== null) return;
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  if (wrap.kind !== "owner") return;
  const roomKey = await openOwnerWrap({ roomId, account, ct: fromPgBytea(wrap.ct) });
  if (session.isCurrent()) keepHostRoomKey(roomId, roomKey);
}
