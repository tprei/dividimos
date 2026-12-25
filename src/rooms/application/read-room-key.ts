import { useKeyStore } from "@/keys/application/keys-store";
import { epochKey } from "@/keys/application/epoch-keys";
import { ensureSessionAccountKeys, settleAccountKeys } from "@/keys/application/unlock-account";
import type { RoomView } from "@/rooms/domain/room";
import { getRoomMemberToken, getRoomKeyBytes } from "@/rooms/infrastructure/room-credentials";
import { openRoomOwnerKey, openRoomGroupKey } from "@/rooms/infrastructure/room-key";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

export function roomAccount() {
  const account = useKeyStore.getState().account;
  if (!account) throw new RequestError("account_locked");
  return account;
}

export async function readRoomKey(roomId: string, role: RoomView["role"]): Promise<Uint8Array> {
  if (role === "participant" && getRoomMemberToken(roomId)) {
    const local = getRoomKeyBytes(roomId);
    if (local) return local;
  }
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  const ct = fromPgBytea(wrap.ct);
  if (wrap.kind === "owner") {
    if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
    const { userId, selfDataKey } = roomAccount();
    return openRoomOwnerKey({ roomId, hostUserId: userId, ownerKey: selfDataKey, ct });
  }
  if (role === "host") throw new RequestError("room_host_required");
  await settleAccountKeys();
  const key = await epochKey(wrap.groupId, wrap.epoch);
  if (!key) throw new RequestError("group_locked");
  return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey: key, ct });
}
