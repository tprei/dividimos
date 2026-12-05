import { fromPgBytea } from "@/lib/e2ee/bytes";
import { openRoomGroupKey, openRoomOwnerKey } from "@/lib/e2ee/room-key";
import { decodeLedgerRoomKey } from "@/lib/ledger/decode";
import { useKeyStore } from "@/stores/key-store";
import type { AssignmentRoomView } from "@/types/assignment-room";
import { getAssignmentRoomKeyBytes, getAssignmentRoomMemberToken } from "./assignment-rooms";
import { rpc } from "./client";
import { LedgerError } from "./errors";
import { epochKey } from "./keyring";
import { ensureSessionAccountKeys } from "./keys";

export function roomAccount() {
  const account = useKeyStore.getState().account;
  if (!account) throw new LedgerError("account_locked");
  return account;
}

export async function readRoomKey(roomId: string, role: AssignmentRoomView["role"]): Promise<Uint8Array> {
  if (role === "participant" && getAssignmentRoomMemberToken(roomId)) {
    const local = getAssignmentRoomKeyBytes(roomId);
    if (local) return local;
  }
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  const ct = fromPgBytea(wrap.ct);
  if (wrap.kind === "owner") {
    if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
    const { userId, selfDataKey } = roomAccount();
    return openRoomOwnerKey({ roomId, hostUserId: userId, ownerKey: selfDataKey, ct });
  }
  if (role === "host") throw new LedgerError("room_host_required");
  const key = await epochKey(wrap.groupId, wrap.epoch);
  if (!key) throw new LedgerError("group_locked");
  return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey: key, ct });
}
